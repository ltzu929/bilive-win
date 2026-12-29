"""重放一个批量候选。默认只预览，--run 才向 MiMo 发请求。"""
import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))

from bilive.analysis import blind
from bilive.analysis.batch_transport import build_batch_line, parse_batch_result
from bilive.analysis.pipeline import AnalysisPipeline, read_danmaku
from bilive.config.secrets import load_secret_env
from bilive.config.settings import load_settings
from bilive.domain.models import task_id_from_source_relpath
from bilive.network import use_direct_network
from bilive.worker.locks import ProcessLock


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('recording', type=Path)
    parser.add_argument('candidate', type=int, help='候选序号，从 1 开始')
    parser.add_argument('--groups', default='AE', choices=['AE', 'ADE', 'ACD', 'ABCD', 'ABCDE'])
    parser.add_argument('--corrected', type=Path, help='人工校对的完整时间轴文本')
    parser.add_argument('--run', action='store_true')
    args = parser.parse_args()
    source = args.recording.resolve()
    os.chdir(ROOT)
    load_secret_env(ROOT / '.secrets/env')
    use_direct_network()
    settings = load_settings()
    mimo = settings.mimo
    wb = SimpleNamespace(artifacts=Path(os.environ.get('BILIVE_ARTIFACTS_DIR', 'artifacts')).resolve())
    rel = source.relative_to(settings.videos_root().resolve()).as_posix()
    folder = wb.artifacts / 'candidates' / task_id_from_source_relpath(rel)
    plan = blind.read(folder / 'nightly-batch' / 'analysis-plan.json')
    history = blind.read(source.with_suffix('.mp4.task.json'))
    stat = source.stat()
    if (history.get('batch_run') != plan['batch_run'] or plan['source_relpath'] != rel
            or plan['source_signature'] != [stat.st_size, stat.st_mtime_ns] or plan['model'] != mimo.model):
        parser.error('源文件、模型或批次已改变')
    cid = f'candidate-{args.candidate}'
    entry = next((e for e in history['candidates'] if e.get('custom_id') == cid), None)
    if not entry or not plan['transcripts'].get(cid):
        parser.error('找不到该候选或预转写')
    ctx = plan.get('blind', {}).get(cid) or blind.context_for(
        AnalysisPipeline(settings, None, None), entry, read_danmaku(source.with_suffix('.xml')),
        plan['transcripts'][cid], plan['artist'], '')
    if 'B' in args.groups and not args.corrected:
        parser.error('B 组必须提供 --corrected')
    corrected = args.corrected.read_text(encoding='utf-8-sig') if args.corrected else None
    print(ctx['candidate_transcript'])
    print('精选弹幕\n' + ctx['selected_chat'])
    if not args.run:
        return
    signature = [plan['batch_run'], cid, args.groups, corrected, blind.GUIDE, ctx, mimo.model, mimo.fps]
    run = hashlib.sha256(json.dumps(signature, sort_keys=True).encode()).hexdigest()
    cache = wb.artifacts / 'blind-replay' / run
    video = folder / f"candidate-{round(entry['start']*1000)}-{round(entry['end']*1000)}.mp4"
    cards, usage, errors = {}, {}, {}
    with ProcessLock(cache / 'run.lock'):
        line = None
        for code in args.groups:
            # E 依赖 A 的切点。读到 A 后先检查，避免白跑中间的付费音画组。
            if 'E' in args.groups and 'A' in cards and not cards['A']['span']:
                parser.error('原版没有有效选段，无法文本复核')
            path = cache / f'{code}.json'
            if code == 'E':
                receipt = blind.review_receipt(path, mimo, ctx, cards['A'])
                if 'card' not in receipt:
                    errors[code] = receipt.get('error', '复核请求无回执，未重复发送')
                    usage[code] = receipt.get('usage', {})
                    if len(cards) < 2:
                        parser.error(errors[code])
                    print(errors[code], file=sys.stderr)
                    continue
                cards[code], usage[code] = receipt['card'], receipt['usage']
                continue
            if path.exists():
                previous = blind.read(path)
                if 'card' not in previous:
                    parser.error(f'{code} 组有未确认的调用，不自动重复计费')
                cards[code], usage[code] = previous['card'], previous['usage']
                continue
            if code == 'A' and args.groups in ('AE', 'ADE'):
                part = next(p for p in plan['parts'] if cid in p['custom_ids'])
                i = plan['parts'].index(part)
                row = blind.read(folder / 'nightly-batch' / f'result-{i}.json')[cid]
            else:
                from openai import OpenAI
                if line is None:
                    params = dict(ctx)
                    params.pop('selected_chat')
                    params.pop('homophones', None)
                    params['candidate_core_start'] = params.pop('core_start')
                    params['candidate_core_end'] = params.pop('core_end')
                    line = build_batch_line(cid, mimo, video_path=str(video), **params)
                request = json.loads(line if code == 'A' else blind.variant(line, code, ctx, corrected))
                body = request['body']
                with OpenAI(api_key=os.environ['MIMO_API_KEY'], base_url=mimo.base_url, max_retries=0) as client:
                    blind.write(path, {'requested': True})
                    extra = {'thinking': body.pop('thinking')}
                    result = client.chat.completions.create(**body, extra_body=extra, timeout=mimo.timeout)
                    row = {'response': {'status_code': 200, 'body': result.model_dump()}}
            result = parse_batch_result(row, artist=plan['artist'], model=mimo.model,
                                        duration=ctx['candidate_duration'])
            transcript = corrected if code == 'B' else ctx['candidate_transcript']
            cards[code], usage[code] = blind.card(result, transcript), result.token_usage
            blind.write(path, {'card': cards[code], 'usage': usage[code]})
        key = blind.make_trial(wb, rel, entry, run, mimo.model, cards, usage, errors)
        print(f'http://127.0.0.1:2233/workbench/#/blind?id={key}')


if __name__ == '__main__':
    main()
