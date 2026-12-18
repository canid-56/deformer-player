"""Start DeFormer Player:  uv run python -m backend [--open] [--cpu] [--port 8000]"""
import argparse
import os
import threading
import webbrowser


def main():
    ap = argparse.ArgumentParser(description="DeFormer Player (local web UI for DeFormer)")
    ap.add_argument("--host", default="127.0.0.1", help="address to listen on (default: this PC only)")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--open", action="store_true", help="open the UI in the web browser")
    ap.add_argument("--cpu", action="store_true", help="separate on the CPU even if a GPU is available (very slow)")
    args = ap.parse_args()
    if args.cpu:
        os.environ["DEFORMER_PLAYER_DEVICE"] = "cpu"

    import uvicorn

    url = f"http://{args.host}:{args.port}"
    print(f"\n  DeFormer Player: {url}  （このウィンドウを閉じると終了します）\n", flush=True)
    if args.open:
        threading.Timer(3.0, lambda: webbrowser.open(url)).start()
    uvicorn.run("backend.main:app", host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
