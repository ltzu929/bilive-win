import importlib
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from test_source_review import env


@pytest.fixture
def client(env, monkeypatch):
    wb, _, _ = env
    api = importlib.import_module('bilive.api.app')
    monkeypatch.setattr(api, 'workbench', wb)
    monkeypatch.setattr(api, 'jobs', wb.jobs)
    monkeypatch.setattr(api, 'worker_control', SimpleNamespace(status=lambda: {'state': 'paused'}))
    return TestClient(api.app)


def forbidden(*args, **kwargs):
    pytest.fail('the lightweight endpoint must not scan history or media')


def test_clip_summary_paging_preserves_cards_without_scanning_jobs(env, client, monkeypatch):
    wb, _, _ = env
    monkeypatch.setattr(wb.jobs, 'valid_jobs', forbidden)
    monkeypatch.setattr(wb, 'detail', forbidden)
    monkeypatch.setattr(wb, 'list', forbidden)
    for sid in ('a', 'c', 'd'):
        wb.save(dict(segment_id=sid, title=sid, source_relpath='session.mp4',
                     state='awaiting_publish', final_path='latest.mp4', chat_cuts=[[1, 2]],
                     subtitle_text='excluded', raw_model_response='excluded'))
    (wb.root / 'b.json').write_text('{', encoding='utf-8')
    page = client.get('/api/clips?limit=2').json()
    assert page['next_offset'] == 2 and page['skipped'] == 1
    assert page['items'] == [dict(segment_id='a', title='a', source_relpath='session.mp4',
                                  state='awaiting_publish', final_path='latest.mp4', chat_cuts=[[1, 2]])]
    last = client.get('/api/clips?limit=2&offset=2').json()
    assert [s['segment_id'] for s in last['items']] == ['c', 'd']
    assert last['next_offset'] is None and client.get('/api/clips?limit=201').status_code == 422


def test_live_progress_only_reads_known_job_and_sidecar(env, client, monkeypatch):
    wb, _, task = env
    job = wb.jobs.submit('start_analysis', task)
    wb.jobs.claim('owner')
    history = wb.videos / 'session.mp4.task.json'
    history.write_text(json.dumps({'status': 'processing', 'candidates': [
        {'state': 'drop', 'raw_model_response': 'excluded'} for _ in range(20)
    ] + [{'state': 'processing', 'timings': {'judgment': {'status': 'processing', 'extra': 1}}}]}))
    monkeypatch.setattr(wb.jobs, 'valid_jobs', forbidden)
    monkeypatch.setattr(wb, 'list', forbidden)
    monkeypatch.setattr(type(wb.root), 'rglob', forbidden)
    url = f'/api/recordings/{task}/analysis-progress'
    data = client.get(url, params={'job_id': job.job_id, 'offset': 20}).json()
    assert data['analysis_job']['status'] == 'processing'
    assert data['worker']['state'] == 'paused'
    assert data['evidence']['summary']['completed'] == 20
    assert data['evidence']['candidates'] == [
        {'state': 'processing', 'timings': {'judgment': {'status': 'processing'}}}]
    assert 'excluded' not in client.get(url, params={'job_id': job.job_id}).text
    assert client.get(url, params={'job_id': '../wrong'}).status_code == 422


def test_poll_job_replacement_completion_and_nightly_wait(env, client, monkeypatch):
    wb, _, task = env
    url = f'/api/recordings/{task}/analysis-progress'
    old = wb.jobs.submit('start_analysis', task, {'automatic': True})
    wb.jobs.cancel_pending(old.job_id)
    new = wb.jobs.submit('start_analysis', task)
    other = wb.jobs.submit('start_analysis', 'other')
    for job in (old, other):
        assert client.get(url, params={'job_id': job.job_id}).json()['analysis_job']['job_id'] == new.job_id
    wb.jobs.cancel_pending(new.job_id)
    (wb.videos / 'session.mp4.task.json').write_text(json.dumps({
        'status': 'batch_waiting', 'batch_stage': 'submitted'}))
    original = wb.jobs.valid_jobs
    def active_only(status):
        assert status.value in {'pending', 'processing'}
        return original(status)
    monkeypatch.setattr(wb.jobs, 'valid_jobs', active_only)
    data = client.get(url).json()
    assert data['analysis_job'] is None and data['evidence']['batch_stage'] == 'submitted'
