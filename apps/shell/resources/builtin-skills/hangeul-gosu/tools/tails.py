# -*- coding: utf-8 -*-
"""rhwp 쪽 그림(svg)에서 '꼬리 줄'(앞줄에 이어 한두 글자·한 낱말만 넘어간 줄)을 찾아 보고한다. 고치지는 않는다.
python3 tails.py dir [max글자=3]  → 쪽, 앞줄 끝, 꼬리"""
import sys, os, re, glob, os, html, json
D = sys.argv[1]; MAXC = int(sys.argv[2]) if len(sys.argv) > 2 else 3
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import svgtext
import utf8io; utf8io.stdio()      # 윈도 기본 코드 페이지(cp949)에서도 한글 출력이 깨지지 않게
def lines_of(f):
    return svgtext.lines(open(f, encoding='utf8').read())
out = []
for f in sorted(glob.glob(os.path.join(D, 'r*.svg')))[1:]:
    L = lines_of(f)
    for i in range(1, len(L)):
        a, b = L[i - 1], L[i]
        bt = re.sub(r'\s', '', b['t']); at = re.sub(r'\s', '', a['t'])
        core = re.sub(r'[^0-9A-Za-z가-힣]', '', bt)
        if not (len(core) <= MAXC and 1 <= len(bt) <= MAXC + 2): continue
        if len(at) < 7: continue
        if not (0 < b['y'] - a['y'] <= 2.1 * max(b['fs'], a['fs'])): continue
        # 같은 문단의 이어지는 줄: 앞줄보다 왼쪽에서 시작하지 않고(가운데 정렬은 예외), 앞줄이 충분히 길다
        centered = abs((a['x0'] + a['x1']) / 2 - (b['x0'] + b['x1']) / 2) < 6
        if not (centered or -3 <= b['x0'] - a['x0'] <= 24): continue
        if a['x1'] - a['x0'] < 12 * a['fs'] * 0.5: continue
        if abs(a['fs'] - b['fs']) > 0.6: continue      # 글자 크기가 다르면 다른 문단이다(제목 아래 표 머리 칸 등)
        out.append((os.path.basename(f)[1:3], at[-12:], bt))
for p, a, b in out: print(p, '…' + a, '/', b)
print('tails', len(out))
json.dump(out, open(os.path.join(D, 'tails.json'), 'w', encoding='utf8'), ensure_ascii=False)
