"""Low-VRAM inference for DeFormer.

License: CC BY-NC 4.0 (https://creativecommons.org/licenses/by-nc/4.0/).
Adapted from DeFormer (https://github.com/facebookresearch/DeFormer),
Copyright (c) Meta Platforms, Inc. and affiliates, licensed CC BY-NC 4.0.
Changes: slot-chunked decoding, chunked residual attention / MLP layers,
dtype-consistent attention, resumable streaming overlap-add (`iter_tensor`).
Unlike the rest of this repository (CC BY 4.0, https://github.com/canid-56/deformer-player),
this file is non-commercial only.

The reference `DeFormer.forward` folds all K=12 slots onto the batch axis before
the shared decoder, so the full-resolution fusion layers hold K copies of large
activations at once (sized for an 80 GB H100). The decoder treats every slot
row independently, so decoding the slots a few at a time gives the same result
with a fraction of the peak memory. It also lets us skip stems nobody asked for.
"""
from __future__ import annotations

import typing as tp

import torch
import torch.nn.functional as F

from deformer import DeFormer, Separator
from deformer.model.blocks import PerSlotReadout
from deformer.model.layers import JointAttention, ResidualAttention, ResidualMLP


def _attention_forward(self, x: torch.Tensor, ids: torch.Tensor) -> torch.Tensor:
    """`JointAttention.forward` with q/k/v brought to one dtype.

    Under bf16 autocast the reference leaves q/k in fp32 (RMSNorm's fp32 scale
    promotes them) while v is bf16. SDPA then cannot use a fused kernel and
    materialises the full [L, L] score matrix (~7 GB in the De-Mix bottleneck).
    Promoting v to fp32 keeps the reference numerics and lets SDPA pick the
    memory-efficient kernel.
    """
    B, L, C = x.shape
    q, k, v = self.qkv(x).view(B, L, 3, self.num_heads, self.head_dim).permute(2, 0, 3, 1, 4)
    cos, sin = self.rope(ids)
    q = self.rope.rotate(self.q_norm(q), cos, sin)
    k = self.rope.rotate(self.k_norm(k), cos, sin)
    dtype = torch.promote_types(torch.promote_types(q.dtype, k.dtype), v.dtype)
    o = F.scaled_dot_product_attention(q.to(dtype), k.to(dtype), v.to(dtype))
    return self.out(o.transpose(1, 2).reshape(B, L, C))


CHUNK_TOKENS = 8192    # tokens per chunk in the residual attention / MLP layers


def _residual_attention_forward(self, x: torch.Tensor) -> torch.Tensor:
    """`ResidualAttention.forward`, run over the independent sequences of x [N, L, C] a few at a time."""
    N, L, C = x.shape
    step = max(1, CHUNK_TOKENS // L)
    if N <= step:
        return x + self.attn(self.norm(x), self.ids)
    out = torch.empty_like(x)
    for i in range(0, N, step):
        xi = x[i:i + step]
        out[i:i + step] = xi + self.attn(self.norm(xi), self.ids)
    return out


def _residual_mlp_forward(self, x: torch.Tensor) -> torch.Tensor:
    """`ResidualMLP.forward` (position-wise), run over CHUNK_TOKENS positions at a time."""
    flat = x.reshape(-1, x.shape[-1])
    if flat.shape[0] <= CHUNK_TOKENS:
        return x + self.mlp(self.norm(x))
    out = torch.empty_like(flat)
    for i in range(0, flat.shape[0], CHUNK_TOKENS):
        xi = flat[i:i + CHUNK_TOKENS]
        out[i:i + CHUNK_TOKENS] = xi + self.mlp(self.norm(xi))
    return out.view_as(x)


def patch_attention() -> None:
    """Install the dtype-consistent attention and chunked residual layers (idempotent)."""
    JointAttention.forward = _attention_forward
    ResidualAttention.forward = _residual_attention_forward
    ResidualMLP.forward = _residual_mlp_forward


@torch.inference_mode()
def forward_chunked(model: DeFormer, mix: torch.Tensor, slot_ids: tp.Sequence[int],
                    group: int = 1) -> torch.Tensor:
    """mix [B, C, L] -> stems [B, len(slot_ids), C, L], decoding `group` slots per pass."""
    B, _, L = mix.shape
    cfg = model.cfg
    assert L == cfg.segment_samples
    spec = model._stft(F.pad(mix, (0, cfg.stft_padding())))
    with model._body_autocast(spec):
        latent, levels = model._encode(spec)
        slots = model.bottleneck(latent)                                # [B, K, Fr, T, C]
    del latent
    outs = []
    for i in range(0, len(slot_ids), group):
        ids = list(slot_ids[i:i + group])
        g = len(ids)
        with model._body_autocast(spec):
            x = slots[:, ids].permute(0, 1, 4, 2, 3).flatten(0, 1)       # [B*g, C, Fr, T]
            for fusion, upsample, (skip, sizes, sizes_in) in zip(
                    model.fusions, model.upsamplers, reversed(levels)):
                x = fusion(x, skip.repeat_interleave(g, dim=0))
                if isinstance(upsample, PerSlotReadout):
                    xs = x.view(B, g, *x.shape[1:])
                    x = torch.stack([upsample.slots[k](xs[:, j], sizes, sizes_in)
                                     for j, k in enumerate(ids)], dim=1).flatten(0, 1)
                else:
                    x = upsample(x, sizes, sizes_in)
        outs.append(model._istft(x, B)[..., :L].float())
        del x
    return torch.cat(outs, dim=1)


class LowMemSeparator(Separator):
    """`Separator` whose windows go through `forward_chunked` and only the requested stems."""

    def __init__(self, model: DeFormer, overlap: float = 0.5, batch_size: int = 1, group: int = 1,
                 progress: tp.Optional[tp.Callable[[float], None]] = None):
        super().__init__(model, overlap, batch_size)
        self.group = group
        self.progress = progress
        self._slot_ids: tp.List[int] = list(range(len(model.cfg.sources)))

    @torch.no_grad()
    def iter_tensor(self, wav: torch.Tensor, start_sample: int = 0) -> tp.Iterator[tp.Tuple[float, torch.Tensor]]:
        """[C, N] at the model rate -> yields (progress, finished samples [K', C, n_new]) in order.

        Same overlap-add as the reference. Samples before the next window's start
        receive no further contributions, so they are final and can be emitted
        while the rest of the song is still being separated.

        `start_sample` resumes a stopped run: windows that end before it are
        skipped, the ones overlapping it are recomputed, and output starts at
        `start_sample` - identical to the uninterrupted result.
        """
        seg = self.cfg.segment_samples
        n = wav.shape[-1]
        wav = F.pad(wav.float().cpu(), (0, max(0, seg - n)))
        starts = self._window_starts(wav.shape[-1])
        weight = torch.hann_window(seg, periodic=True).clamp_min(1e-2)
        acc = torch.zeros(len(self._slot_ids), wav.shape[0], wav.shape[-1])
        norm = torch.zeros(wav.shape[-1])
        emitted = min(start_sample, n)
        first = next((i for i, s in enumerate(starts) if s + seg > start_sample), len(starts))
        for i in range(first, len(starts), self.batch_size):
            batch = starts[i:i + self.batch_size]
            chunks = torch.stack([wav[:, s:s + seg] for s in batch]).to(self.device)
            out = forward_chunked(self.model, chunks, self._slot_ids, self.group).cpu()
            for s, stems in zip(batch, out):
                acc[..., s:s + seg] += stems * weight
                norm[s:s + seg] += weight
            nxt = i + len(batch)
            final = min(starts[nxt] if nxt < len(starts) else wav.shape[-1], n)
            frac = min(1.0, nxt / len(starts))
            if self.progress:
                self.progress(frac)
            if final > emitted:
                yield frac, acc[..., emitted:final] / norm[emitted:final].clamp_min(1e-8)
                emitted = final

    def select(self, stems: tp.Optional[tp.Sequence[str]] = None) -> tp.List[str]:
        """Choose which stems the next separation computes; returns them in model order."""
        names = [s for s in self.cfg.sources if s in (stems or self.cfg.sources)]
        self._slot_ids = [self.cfg.sources.index(s) for s in names]
        return names

    def separate_tensor(self, wav: torch.Tensor) -> torch.Tensor:
        """[C, N] -> [K', C, N] for the selected slots."""
        return torch.cat([chunk for _, chunk in self.iter_tensor(wav)], dim=-1)

    def separate(self, wav, sample_rate=None, stems=None):
        names = list(stems or self.cfg.sources)
        self._slot_ids = [self.cfg.sources.index(s) for s in names]
        # The parent indexes the [K, C, N] output by the slot's global index; present a
        # view with our subset in global order so that lookup stays correct.
        sources, self.cfg.sources = self.cfg.sources, names
        try:
            return super().separate(wav, sample_rate, names)
        finally:
            self.cfg.sources = sources
