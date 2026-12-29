import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from bilive.analysis import blind
from test_batch_pipeline import TASK, clip, response


@pytest.fixture
def replay(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1]))
    from scripts import blind_replay

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(blind_replay, 'ROOT', tmp_path)
    monkeypatch.setattr(blind_replay, 'load_secret_env', lambda path: None)
    monkeypatch.setattr(blind_replay, 'use_direct_network', lambda: None)
    mimo = SimpleNamespace(model='mimo-v2.6-flash', fps=1, base_url='https://example.invalid', timeout=5)
    settings = SimpleNamespace(mimo=mimo, videos_root=lambda: tmp_path)
    monkeypatch.setattr(blind_replay, 'load_settings', lambda: settings)
    monkeypatch.setenv('BILIVE_ARTIFACTS_DIR', str(tmp_path))
    monkeypatch.setenv('MIMO_API_KEY', 'test')
    source = tmp_path / 'session.mp4'
    source.touch()
    cid = 'candidate-1'
    entry = dict(custom_id=cid, start=0, end=6, burst_start=1)
    blind.write(source.with_suffix('.mp4.task.json'), dict(batch_run='run', candidates=[entry]))
    folder = tmp_path / 'candidates' / TASK / 'nightly-batch'
    ctx = dict(artist='主播', candidate_duration=6, core_start=1, core_end=2, guidance='',
               candidate_transcript='0.20s 普通台词', selected_chat='', danmaku_text='')
    blind.write(folder / 'analysis-plan.json', dict(
        batch_run='run', source_relpath=source.name, source_signature=[0, source.stat().st_mtime_ns],
        model=mimo.model, artist=ctx['artist'], transcripts={cid: True}, blind={cid: ctx},
        parts=[dict(custom_ids=[cid])]))
    body = dict(thinking={}, messages=[{}, {'content': [{}, {'text': ''}]}])
    encode = MagicMock(return_value=json.dumps(dict(custom_id=cid, body=body)).encode())
    monkeypatch.setattr(blind_replay, 'build_batch_line', encode)
    client = MagicMock()
    monkeypatch.setattr('openai.OpenAI', client)
    create = client.return_value.__enter__.return_value.chat.completions.create
    monkeypatch.setattr(sys, 'argv', ['blind_replay.py', str(source), '1', '--groups', 'ADE', '--run'])
    return blind_replay.main, folder / 'result-0.json', encode, create


def test_ade_rejects_empty_original_before_video_or_paid_requests(replay, capsys):
    run, result, encode, create = replay
    blind.write(result, {'candidate-1': response('candidate-1', [])})
    for _ in range(2):  # 夜间结果和本地缓存都应在 D 之前拦截
        with pytest.raises(SystemExit) as error:
            run()
        assert error.value.code == 2
        assert '原版没有有效选段' in capsys.readouterr().err
    encode.assert_not_called()
    create.assert_not_called()


def test_ade_keeps_audio_video_comparison_when_review_fails(replay, tmp_path):
    run, result, encode, create = replay
    blind.write(result, {'candidate-1': response('candidate-1', [clip()])})
    video = response('candidate-1-D', [dict(clip(), title='对照版')])['response']['body']
    create.side_effect = [SimpleNamespace(model_dump=lambda: video),
                          SimpleNamespace(usage=None, choices=[SimpleNamespace(finish_reason='length')])]
    run()
    run()
    encode.assert_called_once()
    assert create.call_count == 2
    trial, = (tmp_path / 'blind').glob('*.json')
    saved = blind.read(trial)
    assert set(saved['cards']) == {'A', 'D'}
    assert saved['cards']['D']['title'] == '对照版'
    assert 'finish_reason=length' in saved['errors']['E']
