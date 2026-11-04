import asyncio
import base64
import json
from pathlib import Path
import subprocess
import time
import urllib.request

import websockets

ROOT = Path('/Users/alex/Documents/Cufolio/briizOS/briizOS.local')
OUT = ROOT / '.impeccable' / 'review'
PROFILE = ROOT / '.kimi' / 'chrome-worlds-cdp'
BROWSER = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
URL = (ROOT / 'world-switcher-lab' / 'index.html').as_uri()

async def main():
    OUT.mkdir(parents=True, exist_ok=True)
    PROFILE.mkdir(parents=True, exist_ok=True)
    port_file = PROFILE / 'DevToolsActivePort'
    port_file.unlink(missing_ok=True)
    process = subprocess.Popen([
        BROWSER, '--headless=new', '--disable-gpu', '--hide-scrollbars',
        f'--user-data-dir={PROFILE}', '--remote-debugging-port=0', 'about:blank'
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    try:
        target = None
        for _ in range(80):
            try:
                if port_file.exists():
                    port = port_file.read_text().splitlines()[0]
                    with urllib.request.urlopen(f'http://127.0.0.1:{port}/json/list', timeout=.5) as response:
                        target = next(item for item in json.load(response) if item['type'] == 'page')
                    break
            except (OSError, IndexError):
                pass
            time.sleep(.1)
        if target is None:
            raise RuntimeError('Browser inspection endpoint did not become ready')

        async with websockets.connect(target['webSocketDebuggerUrl'], max_size=30_000_000) as socket:
            sequence = 0

            async def call(method, params=None):
                nonlocal sequence
                sequence += 1
                current = sequence
                await socket.send(json.dumps({'id': current, 'method': method, 'params': params or {}}))
                while True:
                    message = json.loads(await socket.recv())
                    if message.get('id') == current:
                        if 'error' in message:
                            raise RuntimeError(message['error'])
                        return message.get('result', {})

            async def capture(name):
                result = await call('Page.captureScreenshot', {'format': 'png', 'fromSurface': True})
                (OUT / name).write_bytes(base64.b64decode(result['data']))

            async def viewport(width, height, mobile=False):
                await call('Emulation.setDeviceMetricsOverride', {
                    'width': width, 'height': height, 'deviceScaleFactor': 1, 'mobile': mobile
                })
                await asyncio.sleep(.25)

            await call('Page.enable')
            await call('Runtime.enable')
            await viewport(1440, 1000)
            await call('Page.navigate', {'url': URL})
            await asyncio.sleep(1.4)
            await capture('desktop.png')

            await call('Runtime.evaluate', {'expression': "document.querySelector('[data-world=music]').click()"})
            await asyncio.sleep(1.3)
            await capture('desktop-music.png')

            await call('Runtime.evaluate', {'expression': "document.querySelector('#reset-worlds').click()"})
            await viewport(390, 844, True)
            await asyncio.sleep(1.2)
            await capture('mobile.png')

            await call('Runtime.evaluate', {'expression': "document.querySelector('[data-world=school]').click()"})
            await asyncio.sleep(1.3)
            await capture('mobile-school.png')

            state = await call('Runtime.evaluate', {
                'expression': "JSON.stringify({active:document.querySelector('.world-switcher').dataset.active,width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth})",
                'returnByValue': True
            })
            print(state['result']['value'])
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

asyncio.run(main())
