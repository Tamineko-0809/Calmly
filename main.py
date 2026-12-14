# Calmly Pico W ─ 5本のLEDテープ(各5個)を、それぞれ別のGPIOにつないで光らせる
# 色・明るさ・タイミングの計算はすべてアプリ側。Pico W は受け取った色を表示するだけ。
#
# 事前準備:  PCで  mpremote mip install aioble
# このファイルを Pico W に main.py として保存。
#
# 受信データ (アプリ → Pico W):
#   3バイト  R,G,B                      → 5本すべて同じ色 (今のアプリはこちら)
#   15バイト R,G,B を5本分 (1本目から順) → 本数ごとに別の色 (将来用)
import asyncio
import bluetooth
import aioble
import time
from machine import Pin
import neopixel

# ===== 配線 (ここだけ自分の配線に合わせて変更) =====
PINS = [0, 1, 2, 3, 4]   # 各テープのデータ線をつないだ GPIO 番号 (GP0〜GP4)
LEDS_PER_STRIP = 5       # 1本あたりのLED数
# ====================================================
MAX_LEVEL = 128    # 安全のための上限 (これを超える値は切り詰める)
BOOT_TEST = True   # 起動時に、1本ずつ赤く点灯して配線を確認
DEBUG = True       # True: 受信した色を1回ごとに表示 (調査用。問題なければ False に)

N = len(PINS)
strips = [neopixel.NeoPixel(Pin(p), LEDS_PER_STRIP) for p in PINS]

SVC = bluetooth.UUID('6e400001-b5a3-f393-e0a9-e50e24dcca9e')
CHR = bluetooth.UUID('6e400002-b5a3-f393-e0a9-e50e24dcca9e')
svc = aioble.Service(SVC)
ch = aioble.Characteristic(svc, CHR, write=True, write_no_response=True, capture=True)
aioble.register_services(svc)


def clamp(v):
    return v if v < MAX_LEVEL else MAX_LEVEL


def show_all(r, g, b):
    c = (clamp(r), clamp(g), clamp(b))
    for s in strips:
        s.fill(c)
        s.write()


def show_each(d):
    for i, s in enumerate(strips):
        s.fill((clamp(d[i * 3]), clamp(d[i * 3 + 1]), clamp(d[i * 3 + 2])))
        s.write()


async def rx():
    while True:
        _, d = await ch.written()
        n = len(d)
        if n >= N * 3:
            show_each(d)
        elif n >= 3:
            show_all(d[0], d[1], d[2])
        else:
            print("bad packet", d)
            continue
        if DEBUG:
            print("rx", n, list(d[:6]))


async def adv():
    while True:
        try:
            print("advertising")
            async with await aioble.advertise(250_000, name="Calmly", services=[SVC]) as c:
                print("connected")
                await c.disconnected(timeout_ms=None)
        except Exception as e:
            print("error:", e)   # 例: advertising payload too long → name を短くする
            await asyncio.sleep_ms(1000)
        show_all(0, 0, 0)        # 切断されたら消灯
        print("disconnected")


async def main():
    await asyncio.gather(rx(), adv())


if BOOT_TEST:
    for i, s in enumerate(strips):
        print("test strip", i, "GP%d" % PINS[i])
        for k in range(LEDS_PER_STRIP):
            s[k] = (30, 0, 0)
            s.write()
            time.sleep(0.12)
        time.sleep(0.2)
    time.sleep(0.5)
show_all(0, 0, 0)
print("ready")
asyncio.run(main())
