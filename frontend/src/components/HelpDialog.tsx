import { useEffect } from "react";

const K = ({ children }: { children: React.ReactNode }) => <kbd>{children}</kbd>;

/** Feature overview and keyboard shortcuts. Opened from the top bar or with "?". */
export function HelpDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal help" role="dialog" aria-modal="true" aria-label="ヘルプ" onMouseDown={(e) => e.stopPropagation()}>
        <div className="help-head">
          <h2>ヘルプ</h2>
          <button className="ghost" onClick={onClose} title="閉じる（Esc）">✕</button>
        </div>

        <section>
          <h3>基本の流れ</h3>
          <ol>
            <li>左下の「読み込み元」から曲を選ぶ（またはウィンドウにファイルをドロップ）</li>
            <li>モデルと出力するパートを選んで「分離を開始」</li>
            <li>分離が終わった所から順に、パートごとに聴けます（最後まで待つ必要はありません）</li>
          </ol>
        </section>

        <section>
          <h3>再生</h3>
          <table>
            <tbody>
              <tr><td><K>Space</K></td><td>再生 / 一時停止</td></tr>
              <tr><td><K>←</K> <K>→</K></td><td>5秒戻る / 進む</td></tr>
              <tr><td><K>Shift</K>+<K>←</K> <K>→</K></td><td>1秒戻る / 進む</td></tr>
              <tr><td>タイムライン・波形をクリック</td><td>その位置へ移動</td></tr>
            </tbody>
          </table>
        </section>

        <section>
          <h3>📍 マーカー（耳コピ用）</h3>
          <p className="sub">聴き直したい場所に印を付けて、キー1つで何度でもそこから再生できます。</p>
          <table>
            <tbody>
              <tr><td><K>1</K>〜<K>9</K> <K>0</K></td><td>空きなら今の位置を登録、登録済みならそこから再生</td></tr>
              <tr><td><K>Shift</K>+数字</td><td>今の位置で登録し直し</td></tr>
              <tr><td>マーカー欄のスロット</td><td>クリックで同じ操作。✕ で削除（曲ごとに保存されます）</td></tr>
            </tbody>
          </table>
        </section>

        <section>
          <h3>ミキサー</h3>
          <table>
            <tbody>
              <tr><td><b className="tag solo">S</b> ソロ</td><td>そのパートだけ聴く（他は自動でミュート、複数可）</td></tr>
              <tr><td><b className="tag mute">M</b> ミュート</td><td>消音。ミュート中のパートは読み込まないのでメモリも節約</td></tr>
              <tr><td>音量フェーダー</td><td>ダブルクリックで100%に戻す</td></tr>
              <tr><td>⋮⋮ をドラッグ</td><td>パートの並べ替え（順番は記憶されます）</td></tr>
              <tr><td>原曲 ⇄ リミックス</td><td>クロスフェーダーで原曲と聴き比べ（両端の文字クリックで切り替え）</td></tr>
            </tbody>
          </table>
          <p className="sub small-note">ほとんど音の入っていないパートは自動でミュートされ、途中から鳴り始めたら自動で解除されます。</p>
        </section>

        <section>
          <h3>表示</h3>
          <table>
            <tbody>
              <tr><td>🔍 − / スライダー / 🔍 +</td><td>横方向の拡大・縮小（スライダーはダブルクリックで全体）</td></tr>
              <tr><td>ホイールボタンを押したままドラッグ</td><td>横スクロール（タイムライン下のバーでも可）</td></tr>
            </tbody>
          </table>
        </section>

        <section>
          <h3>分離の中止・再開と書き出し</h3>
          <ul>
            <li>「中止」で、そこまでを書き出すか破棄するかを選べます。書き出した曲は後から「続きから再開」できます</li>
            <li>「今のミックスを書き出し」で、音量・ミュート・ソロ・クロスフェードの状態をそのままWAVに保存します</li>
            <li>他のツールで分離したフォルダも「▶ プレーヤーで開く」で再生できます（mix / original があれば原曲として使います）</li>
          </ul>
        </section>

        <section className="about">
          <h3>このアプリについて</h3>
          <p>
            <b>DeFormer Player</b> by <a href="https://github.com/canid-56" target="_blank" rel="noreferrer">canid-56</a> —{" "}
            <a href="https://github.com/canid-56/deformer-player" target="_blank" rel="noreferrer">github.com/canid-56/deformer-player</a>
            （<a href="https://creativecommons.org/licenses/by/4.0/deed.ja" target="_blank" rel="noreferrer">CC BY 4.0</a>）
          </p>
          <p className="sub small-note">
            分離には Meta FAIR の <a href="https://github.com/facebookresearch/DeFormer" target="_blank" rel="noreferrer">DeFormer</a>
            （CC BY-NC 4.0・非商用のみ）を使っています。分離した音声の著作権は元の曲の権利者にあります。
            楽器アイコン: game-icons.net（CC BY 3.0）、Material Design Icons（Apache 2.0）。
          </p>
        </section>

        <p className="sub small-note help-foot">このヘルプは <K>?</K> キーでも開けます。</p>
      </div>
    </div>
  );
}
