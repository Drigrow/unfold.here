"""Serve the packaged static sample preview on localhost."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import argparse

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port',type=int,default=4322)
    args=parser.parse_args()
    root=Path(__file__).resolve().parents[1]/'preview'
    if not (root/'index.html').is_file():
        parser.error('preview/ is missing; use the delivered ZIP or build the sample into preview/')
    server=ThreadingHTTPServer(('127.0.0.1',args.port),partial(SimpleHTTPRequestHandler,directory=str(root)))
    print(f'Unfold sample preview: http://127.0.0.1:{args.port}/',flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
    finally:server.server_close()
