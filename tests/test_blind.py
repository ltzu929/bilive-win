import asyncio
import json
from types import SimpleNamespace

import pytest

from bilive.analysis import blind, nightly
from bilive.recorder.server import guard_live_connector
from bilive.worker.preflight import check_action
from test_batch_pipeline import batch, clip, response, setup, TASK
from test_nightly_batch import recording, stamp


def test_media_download_stays_direct_even_with_bad_environment(monkeypatch):
    from bilive.recorder.server import guard_stream_session
    import requests
    monkeypatch.setenv('HTTPS_PROXY', 'http://127.0.0.1:9')
    monkeypatch.setenv('NO_PROXY', '')
    class Recorder:
        def __init__(self):
            self._session = requests.Session()
            self._session.proxies['https'] = 'http://127.0.0.1:9'
    guard_stream_session(Recorder)
    with Recorder()._session as session:
        assert not session.trust_env and not session.proxies
        with pytest.raises(OSError, match='拒绝通过代理'):
            session.get('https://cdn.example/live.flv', proxies={'https': 'http://127.0.0.1:9'})


def test_direct_connector_refuses_even_an_explicit_proxy():
    async def connect(req, **kw):
        return kw['timeout']
    connector = SimpleNamespace(connect=connect)
    guard_live_connector(connector)
    assert asyncio.run(connector.connect(SimpleNamespace(proxy=None), timeout=1)) == 1
    with pytest.raises(OSError):
        asyncio.run(connector.connect(SimpleNamespace(proxy='http://localhost:9'), timeout=1))


def test_session_holds_previous_tasks(monkeypatch):
    monkeypatch.setenv('BILIVE_HELD_JOBS', 'old,older')
    assert not check_action(SimpleNamespace(job_id='old', action='force_expired'))[0]
    assert check_action(SimpleNamespace(job_id='new', action='force_expired'))[0]
    assert check_action(SimpleNamespace(action='force_expired'))[0]


def test_blind_session_does_not_bypass_midnight(recording, monkeypatch):
    r = recording
    monkeypatch.setenv('BILIVE_BLIND_START', str(int(stamp(22, 21, 0))))
    now = stamp(23, 1, 0)
    assert nightly.register_remux(r.wb, r.rel, now=now)
    state = nightly._read(nightly._pending(r.wb, r.task))
    assert state['blind_cutoff'] == stamp(23, 0, 0)
    assert not nightly._due(state, now, nightly.dispatch_cutoff(now))
    assert nightly._due(state, stamp(24, 0, 0), stamp(24, 0, 0))


def test_chat_disambiguation():
    rows = [(30, '无关早期弹幕'), (89, '我在接前一句'), (108, '哈哈哈哈'), (111, '[表情]'),
            (148, '回扣大小'), (149, '回扣大小'), (175, '越界')]
    assert blind.select_chat(rows, dict(start=10, end=200, burst_start=100, burst_end=110)) == (
        '79.00s 我在接前一句\n138.00s 回扣大小')


def test_phonetic_candidates_do_not_rewrite_correct_words():
    assert blind.homophones('小鸟艺人好奇怪啊') == ['小鸟艺人 → 小鸟依人']
    assert blind.homophones('小鸟依人') == []
    assert '一心一亿 → 一心一意' in blind.homophones('一心一亿')


@pytest.mark.parametrize('finish,content,reason', [
    ('length', '{}', 'finish_reason=length'),
    ('content_filter', '', 'content_filter'),
    ('stop', 'invalid', '有效 JSON'),
    ('stop', '{"title":"测试","angle":"解释"}', 'evidence'),
])
def test_failed_review_retains_reason_and_never_resends(tmp_path, monkeypatch, finish, content, reason):
    calls = []
    def review(*args):
        calls.append(1)
        choice = SimpleNamespace(finish_reason=finish, message=SimpleNamespace(content=content))
        blind.parse_review(SimpleNamespace(choices=[choice]), '', [1, 3])
    monkeypatch.setattr(blind, 'reread', review)
    path = tmp_path / 'review.json'
    first = blind.review_receipt(path, None, {}, {})
    assert reason in first['error']
    assert blind.review_receipt(path, None, {}, {}) == first
    assert calls == [1]
    blind.write(path, {'requested': True})
    assert blind.review_receipt(path, None, {}, {}) == {'requested': True}
    assert calls == [1]


def test_compare_more_informative_peak_even_when_not_first(batch, monkeypatch):
    pipeline, folder, calls = batch
    source = pipeline.workbench.source('session.mp4')
    events = [SimpleNamespace(burst_start=i, burst_end=i+1, start=0, end=6) for i in (1, 3)]
    bindings = [(event, source, vars(event).copy()) for event in events]
    chat = [(1.1, '111')] * 40 + [(3.1, '怎么回事'), (3.2, '？？？'), (3.4, '哈哈哈')]
    monkeypatch.setattr(pipeline, '_recall', lambda *args: (source, 6, chat, {}, {}, bindings))
    monkeypatch.setattr(pipeline, '_prepare', lambda *a, **kw: {'results': b'{}\n', 'transcript': None})
    monkeypatch.setattr(blind, 'variant', lambda *args: b'{}\n')
    pipeline.prepare_batch('session.mp4', TASK, folder, blind=True)
    plan = blind.read(folder / 'analysis-plan.json')
    assert plan['parts'][0]['custom_ids'] == ['candidate-1', 'candidate-2', 'candidate-2-D']


def test_blind_batch_isolated_and_vote_sealed(batch, monkeypatch):
    pipeline, folder, calls = batch
    wb = pipeline.workbench
    pipeline.settings.analysis.pre_judge_asr = True
    pipeline.transcribe = lambda *a, **kw: {'segments': [{'start': .2, 'end': 1.8, 'text': '普通台词'}]}

    def encode(cid, mimo, **kwargs):
        from bilive.vendor.autoslice.mllm_sdk.mimo_video import candidate_request_body
        kwargs.pop('video_path')
        body = candidate_request_body('data:video/mp4;base64,test', model=mimo.model,
                                      fps=mimo.fps, media_resolution=mimo.media_resolution, **kwargs)
        return json.dumps({'custom_id': cid, 'body': body}).encode() + b'\n'

    monkeypatch.setattr('bilive.analysis.batch_pipeline.build_batch_line', encode)
    parts = pipeline.prepare_batch('session.mp4', TASK, folder, blind=True)
    a, d = parts[0].read_bytes().splitlines()
    ctx = blind.read(folder / 'analysis-plan.json')['blind']['candidate-1']
    def content(line):
        return json.loads(line)['body']['messages'][1]['content']
    assert content(a)[0] == content(d)[0]
    assert blind.GUIDE in content(d)[1]['text']
    assert '普通台词' in content(a)[1]['text']
    b = blind.variant(a, 'B', ctx, '校对台词')
    assert content(a)[1]['text'].replace('0.20–1.80s 普通台词', '校对台词') == content(b)[1]['text']
    assert content(blind.variant(a, 'C', ctx))[1]['text'] == content(a)[1]['text'] + '\n' + blind.GUIDE
    rows = {'candidate-1': response('candidate-1', [clip()]),
            'candidate-1-D': response('candidate-1-D', [dict(clip(), title='改进版')])}
    def reread(mimo, context, original):
        calls.append('E')
        return dict(original, title='复核版'), {'total_tokens': 83}
    monkeypatch.setattr(blind, 'reread', reread)
    monkeypatch.setattr(pipeline, '_apply_results', lambda *a: a[-1][0]['results'][0].title)
    assert pipeline.apply_batch('session.mp4', TASK, folder, rows) == '一段回应'
    assert pipeline.apply_batch('session.mp4', TASK, folder, rows) == '一段回应'
    assert calls == ['E']
    item, = blind.overview(wb)
    key = item['id']
    initial = blind.public(wb, key)
    assert len(initial['options']) == 3 and 'versions' not in initial and 'order' not in initial
    assert blind.public(wb, key) == initial
    with pytest.raises(ValueError):
        blind.vote(wb, key, 3, '')
    after = blind.vote(wb, key, -2, '误判了')
    assert after['vote']['note'] == '误判了'
    assert after['options'] == initial['options'] and len(after['versions']) == 3
    with pytest.raises(ValueError):
        blind.vote(wb, key, 0, '')
    with pytest.raises(ValueError):
        blind.public(wb, '../etc')
