"""Cutoff, remote creation and recovery through persisted recording/job state."""
import json
import os
from datetime import datetime
from types import SimpleNamespace

import pytest

from bilive.analysis import nightly
from bilive.analysis.tasks import RecordingTasks
from bilive.db.conn import init_upload_db
from bilive.domain.models import ActionJobStatus, task_id_from_source_relpath
from bilive.jobs.action_jobs import ActionConflict, ActionJobStore
from bilive.lifecycle.review import SourceReview
from bilive.media.subtitle_store import SubtitleStore
from bilive.media.workbench import Workbench
from bilive.upload.queue import UploadQueue


def stamp(day, hour, minute):
    return datetime(2026, 11, day, hour, minute, tzinfo=nightly.BEIJING).timestamp()


class Remote:
    def __init__(self):
        self.uploads = []
        self.created = []
        self.finished = False
        self.lost_response = False

    def upload(self, path):
        assert path.is_file()
        self.uploads.append(path)
        return 'file-test'

    def create(self, file_id, name):
        self.created.append(file_id)
        if self.lost_response:
            raise ConnectionError('response lost after acceptance')
        return 'batch-test'

    def find(self, file_id):
        return 'batch-test' if file_id in self.created else None

    def status(self, batch_id):
        assert batch_id == 'batch-test'
        return {'status': 'completed' if self.finished else 'in_progress'}

    def results(self, status, ids):
        return {cid: {'custom_id': cid, 'response': {'status_code': 200}} for cid in ids}


@pytest.fixture
def recording(tmp_path, monkeypatch):
    videos, artifacts = tmp_path / 'videos', tmp_path / 'artifacts'
    db = tmp_path / 'queue.db'
    init_upload_db(db)
    wb = Workbench(videos, artifacts, ActionJobStore(tmp_path / 'jobs'),
                   SubtitleStore(artifacts / 'subtitles'), UploadQueue(db))
    rel = '123 - Test/session.mp4'
    source = wb.videos / rel
    source.parent.mkdir(parents=True)
    source.write_bytes(b'verified by remux')
    os.utime(source, (stamp(22, 23, 28), stamp(22, 23, 28)))
    policy = dict(nightly_batch_enabled=True, nightly_batch_enabled_at=stamp(22, 20, 0))
    monkeypatch.setattr(nightly, 'profile_for_source', lambda *args: policy)
    applied = []

    def prepare(rel, task, folder):
        folder.mkdir(parents=True, exist_ok=True)
        (folder / 'batch-input-test.jsonl').write_text('{"custom_id":"candidate-1"}\n', encoding='utf-8')
        nightly._write(folder / 'analysis-plan.json', {'parts': [
            {'file': 'batch-input-test.jsonl', 'custom_ids': ['candidate-1']}]})

    def apply(rel, task, folder, rows):
        applied.append(rows)
        nightly._write(source.with_suffix('.mp4.task.json'),
                      {'status': 'done', 'batch_stage': 'completed', 'candidates': [], 'segments': []})
        return {'ok': True, 'candidates': 1}

    return SimpleNamespace(wb=wb, rel=rel, task=task_id_from_source_relpath(rel), source=source,
                           policy=policy, applied=applied, pipeline=SimpleNamespace(
                               prepare_batch=prepare, apply_batch=apply), remote=Remote())


def advance(rec, now):
    return nightly.execute_batch(rec.wb, rec.pipeline, rec.task, clock=lambda: now,
                                 client_factory=lambda: rec.remote)


def test_verified_preparation_cutoff_and_collect_after_restart(recording):
    r = recording
    assert nightly.register_remux(r.wb, r.rel, now=stamp(22, 23, 29))
    assert advance(r, stamp(22, 23, 29))['phase'] == 'queued'
    assert not nightly._folder(r.wb, r.task).exists()
    assert not r.remote.created
    with pytest.raises(ActionConflict):
        RecordingTasks(r.wb).queue(r.task)
    with pytest.raises(ActionConflict):
        SourceReview(r.wb).finish(r.task, no_content=True)
    with pytest.raises(ActionConflict):
        SourceReview(r.wb).active(r.rel)

    wakes = []
    control = SimpleNamespace(wake=lambda: wakes.append(True))
    nightly.schedule_tick(r.wb, control, stamp(22, 23, 29))
    assert not wakes and not r.wb.jobs.busy()
    for _ in range(2):
        nightly.schedule_tick(r.wb, control, stamp(23, 0, 0))
    pending = r.wb.jobs.valid_jobs(ActionJobStatus.PENDING)
    assert len(pending) == 1 and pending[0][1].action == 'nightly_batch'
    r.wb.jobs.cancel_pending(pending[0][1].job_id)
    assert advance(r, stamp(23, 0, 0))['phase'] == 'submitted'
    assert not r.wb.jobs.busy()
    # A cloud wait protects the recording from recycling, but leaves manual
    # work on this source available until the local importer takes its turn.
    manual = r.wb.points(r.rel, 1, 4, '手选反应', '补选')
    assert manual['source_relpath'] == r.rel

    # The next worker only has the saved ledger and the provider's state.
    r.remote.finished = True
    assert advance(r, stamp(23, 9, 0))['phase'] == 'downloaded'
    assert not r.applied
    nightly.schedule_tick(r.wb, control, stamp(23, 12, 0))
    assert not r.wb.jobs.busy()
    assert advance(r, stamp(24, 0, 0))['ok']
    assert r.remote.created == ['file-test'] and len(r.applied) == 1
    assert r.source.with_suffix('.mp4.done').is_file()
    assert not list(nightly._folder(r.wb, r.task).glob('batch-input-*.jsonl'))
    assert advance(r, stamp(24, 0, 1))['already_finished']
    assert nightly.register_remux(r.wb, r.rel, now=stamp(24, 0, 1))
    nightly.check_batch_idle(r.wb, r.task)


def test_missed_midnight_waits_for_following_night(recording):
    r = recording
    assert nightly.register_remux(r.wb, r.rel, now=stamp(22, 23, 31))
    for at in (stamp(22, 23, 31), stamp(23, 0, 1), stamp(23, 12, 0)):
        assert advance(r, at)['phase'] == 'queued'
    assert not nightly._folder(r.wb, r.task).exists()
    assert not r.remote.uploads
    assert advance(r, stamp(24, 0, 0))['phase'] == 'submitted'


def test_lost_create_response_is_found_without_second_charge(recording):
    r = recording
    nightly.register_remux(r.wb, r.rel, now=stamp(22, 23, 28))
    r.remote.lost_response = True
    assert advance(r, stamp(23, 0, 0))['phase'] == 'submitted'
    assert r.remote.created == ['file-test']
    r.remote.finished = True
    assert advance(r, stamp(23, 1, 30))['ok']
    assert len(r.remote.uploads) == len(r.remote.created) == 1


def test_shutdown_after_receipt_does_not_rerun_a_failed_batch(recording, monkeypatch):
    r = recording
    nightly.register_remux(r.wb, r.rel, now=stamp(22, 23, 28))
    r.policy['nightly_batch_enabled'] = False
    cleanup = nightly._release_inputs
    def power_off(folder, path):
        raise SystemExit
    monkeypatch.setattr(nightly, '_release_inputs', power_off)
    with pytest.raises(SystemExit):
        advance(r, stamp(23, 0, 0))
    monkeypatch.setattr(nightly, '_release_inputs', cleanup)
    assert advance(r, stamp(23, 8, 0)) == {'ok': False, 'already_finished': True}
    nightly.check_batch_idle(r.wb, r.task)
    assert not r.remote.created


def test_result_file_temporarily_locked_keeps_cloud_id(recording, monkeypatch):
    r = recording
    nightly.register_remux(r.wb, r.rel, now=stamp(22, 23, 28))
    advance(r, stamp(23, 0, 0))
    r.remote.finished = True
    read = nightly._read
    def locked(path):
        if path.name.startswith('result-'):
            raise PermissionError('sharing violation')
        return read(path)
    monkeypatch.setattr(nightly, '_read', locked)
    with pytest.raises(PermissionError):
        advance(r, stamp(23, 1, 30))
    monkeypatch.setattr(nightly, '_read', read)
    assert advance(r, stamp(23, 1, 31))['ok']
    assert len(r.remote.created) == len(r.applied) == 1


def test_disable_before_sending_and_post_enable_scope(recording):
    r = recording
    r.policy['nightly_batch_enabled'] = False
    assert not nightly.register_remux(r.wb, r.rel)
    r.policy.update(nightly_batch_enabled=True, nightly_batch_enabled_at=stamp(23, 0, 1))
    assert not nightly.register_remux(r.wb, r.rel, now=stamp(23, 12, 0))
    r.policy['nightly_batch_enabled_at'] = stamp(22, 20, 0)
    nightly.register_remux(r.wb, r.rel, now=stamp(22, 23, 28))
    advance(r, stamp(22, 23, 29))
    r.policy['nightly_batch_enabled'] = False
    assert advance(r, stamp(23, 0, 0))['cancelled']
    assert not r.remote.created
    assert json.loads(r.source.with_suffix('.mp4.task.json').read_bytes())['status'] == 'batch_failed'
    assert RecordingTasks(r.wb).queue(r.task).action == 'start_analysis'


def test_remux_worker_prefers_nightly_over_global_realtime(recording, monkeypatch):
    from bilive.worker.runner import Worker
    r = recording
    monkeypatch.setattr('bilive.media.remux.remux_recording', lambda _: SimpleNamespace(
        mp4_path=str(r.source), verified=True))
    monkeypatch.setattr(nightly.time, 'time', lambda: stamp(22, 23, 29))
    worker = Worker(r.wb.jobs, SimpleNamespace(videos_root=r.wb.videos), r.wb.artifacts / 'worker.lock',
                    workbench=r.wb, auto_analysis_enabled=lambda: True)
    action = SimpleNamespace(action='remux_recording', payload={}, target=task_id_from_source_relpath(
        r.source.with_suffix('.flv').relative_to(r.wb.videos).as_posix()))
    assert worker.execute(action)['analysis_mode'] == 'nightly_batch'
    assert not r.wb.jobs.busy() and nightly._pending(r.wb, r.task).exists()
    for _ in range(2):
        nightly.schedule_tick(r.wb, SimpleNamespace(wake=lambda: None), stamp(22, 23, 30))
    assert not r.wb.jobs.busy()
    nightly.schedule_tick(r.wb, SimpleNamespace(wake=lambda: None), stamp(23, 0, 0) + 29)
    job, = [j for _, j in r.wb.jobs.valid_jobs(ActionJobStatus.PENDING)]
    assert job.target == r.task and job.action == 'nightly_batch'


def test_two_recordings_share_whisper_past_dispatch_minute(recording, monkeypatch):
    import sys
    import time
    from bilive.analysis import batch_pipeline, batch_transport
    from bilive.analysis.pipeline import AnalysisPipeline
    from bilive.config.settings import Settings
    from bilive.vendor.autoslice.mllm_sdk import audio_analyzer as audio
    from bilive.worker.runner import Worker

    r = recording
    other = r.source.with_name('second.mp4')
    other.write_bytes(b'second verified recording')
    for source in (r.source, other):
        rel = source.relative_to(r.wb.videos).as_posix()
        assert nightly.register_remux(r.wb, rel, now=stamp(22, 23, 59))
    clock = [stamp(23, 0, 0) + 25]
    start = time.monotonic()
    monkeypatch.setattr(time, 'time', lambda: clock[0] + time.monotonic() - start)
    events = []

    class Model:
        def __init__(self, *args, **kwargs):
            events.append('load')

        def transcribe(self, *args, **kwargs):
            events.append('transcribe')
            return iter([]), SimpleNamespace(language='zh')

    def prepare(pipeline, rel, task, folder, *, blind=False):
        audio.transcribe_audio_whisper('fake.wav', device='cpu')
        clock[0] += 180
        r.pipeline.prepare_batch(rel, task, folder)

    monkeypatch.setitem(sys.modules, 'faster_whisper', SimpleNamespace(WhisperModel=Model))
    monkeypatch.setattr(audio, '_whisper_model', None)
    monkeypatch.setattr(audio, '_whisper_model_key', None)
    monkeypatch.setattr(audio, 'release_gpu_memory', lambda: events.append('release'))
    monkeypatch.setattr(batch_pipeline, 'prepare', prepare)
    monkeypatch.setattr(batch_transport, 'MimoBatchClient', lambda: r.remote)
    pipeline = AnalysisPipeline(Settings(), r.wb, None)
    worker = Worker(r.wb.jobs, None, r.wb.artifacts / 'worker.lock', workbench=r.wb, analysis=pipeline)
    nightly.schedule_tick(r.wb, SimpleNamespace(wake=lambda: None))
    assert worker.run_forever(max_jobs=2, idle_timeout=.1, idle_check_interval=.1) == 2
    assert not [j.result for _, j in r.wb.jobs.valid_jobs(ActionJobStatus.FAILED)]
    assert len(r.remote.created) == 2
    assert events == ['load', 'transcribe', 'transcribe', 'release']
    assert audio._whisper_model is None


def test_global_auto_waits_before_preflight_and_does_not_keep_worker_awake(recording, monkeypatch):
    from bilive.worker.runner import Worker
    r = recording
    job = RecordingTasks(r.wb).queue(r.task, automatic=True)
    calls = []
    pipeline = SimpleNamespace(settings=SimpleNamespace(video=SimpleNamespace(min_source_size_mb=0)),
                               run=lambda rel, task: calls.append('analyzed') or {'ok': True})
    worker = Worker(r.wb.jobs, None, r.wb.artifacts / 'worker.lock', workbench=r.wb, analysis=pipeline,
                    auto_analysis_enabled=lambda: True, preflight=lambda job: (calls.append(job.target) or True, ''))
    cutoff = nightly.midnight(nightly.time.time()) + 86400
    with monkeypatch.context() as daytime:
        daytime.setattr(nightly, 'dispatch_cutoff', lambda now: None)
        assert worker.run_forever(max_jobs=1, idle_timeout=.01, idle_check_interval=.01) == 0
        assert not calls and r.wb.jobs.busy()
    control = SimpleNamespace(wake=lambda: calls.append('wake'))
    nightly.schedule_tick(r.wb, control, cutoff)
    assert calls == ['wake']
    assert worker.run_once(cutoff=cutoff)
    assert calls == ['wake', r.task, 'analyzed']
    assert r.wb.jobs.load_job(r.wb.jobs.root / f'{job.job_id}.done.json').result['ok']


def test_legacy_ready_recording_reuses_prepared_files_at_midnight(recording):
    r = recording
    nightly.register_remux(r.wb, r.rel, now=stamp(22, 22, 0))
    pending = nightly._pending(r.wb, r.task)
    folder = nightly._folder(r.wb, r.task)
    r.pipeline.prepare_batch(r.rel, r.task, folder)
    state = nightly._read(pending)
    state.update(phase='ready', parts=[dict(file='batch-input-test.jsonl', output='result-0.json',
                                           custom_ids=['candidate-1'])])
    nightly._write(pending, state)
    r.pipeline.prepare_batch = lambda *args: pytest.fail('repeated preparation')
    assert advance(r, stamp(22, 23, 30))['phase'] == 'ready'
    assert not r.remote.uploads
    assert advance(r, stamp(23, 0, 0))['phase'] == 'submitted'
    assert len(r.remote.uploads) == 1


@pytest.mark.parametrize('hour,minute,defer', [(5, 59, False), (6, 0, True)])
def test_batch_import_window_is_checked_after_download(recording, hour, minute, defer):
    r = recording
    nightly.register_remux(r.wb, r.rel, now=stamp(22, 23, 28))
    assert advance(r, stamp(23, 0, 0))['phase'] == 'submitted'
    r.remote.finished = True
    result = advance(r, stamp(23, hour, minute))
    if defer:
        assert result['phase'] == 'downloaded' and not r.applied
        # Restart with no provider access. The saved rows are sufficient.
        result = nightly.execute_batch(r.wb, r.pipeline, r.task, clock=lambda: stamp(24, 0, 0),
                                       client_factory=lambda: pytest.fail('unexpected new cloud request'))
    assert result['ok'] and len(r.applied) == 1
    assert len(r.remote.created) == 1


def test_batch_retries_only_unfinished_group_and_keeps_uploaded_file(recording):
    r = recording
    nightly.register_remux(r.wb, r.rel, now=stamp(22, 23, 28))
    def prepare(rel, task, folder):
        folder.mkdir(parents=True)
        parts = []
        for number in (1, 2):
            name = f'batch-input-{number}.jsonl'
            (folder / name).write_text('{}\n')
            parts.append({'file': name, 'custom_ids': [f'candidate-{number}']})
        nightly._write(folder / 'analysis-plan.json', {'parts': parts})
    r.pipeline.prepare_batch = prepare
    r.remote.finished = True
    attempts = []
    def create(file_id, name):
        attempts.append(name)
        if len(attempts) == 2:
            error = RuntimeError('rate limit')
            error.status_code = 429
            raise error
        return 'batch-test'
    r.remote.create = create
    assert advance(r, stamp(23, 0, 0))['phase'] == 'ready'
    assert advance(r, stamp(23, 0, 1))['phase'] == 'ready'
    assert len(attempts) == 2 and not r.applied
    assert advance(r, stamp(23, 0, 2))['ok']
    assert len(attempts) == 3 and attempts[1] == attempts[2] != attempts[0]
    assert len(r.remote.uploads) == 2
    assert len(r.applied) == 1 and set(r.applied[0]) == {'candidate-1', 'candidate-2'}


@pytest.mark.parametrize('batch', [True, False])
def test_manual_analysis_can_replace_only_unstarted_automatic_work(recording, batch):
    r = recording
    tasks = RecordingTasks(r.wb)
    if batch:
        nightly.register_remux(r.wb, r.rel, now=stamp(22, 21, 0))
    else:
        tasks.queue(r.task, automatic=True)
    job = tasks.queue(r.task, replace_queued=True)
    assert job.action == 'start_analysis' and not job.payload
    assert not nightly._pending(r.wb, r.task).exists()
    assert [j.job_id for _, j in r.wb.jobs.valid_jobs(ActionJobStatus.PENDING)] == [job.job_id]


def test_manual_override_never_duplicates_a_submitted_request(recording):
    r = recording
    nightly.register_remux(r.wb, r.rel, now=stamp(22, 21, 0))
    advance(r, stamp(23, 0, 0))
    with pytest.raises(ActionConflict):
        RecordingTasks(r.wb).queue(r.task, replace_queued=True)
    assert len(r.remote.created) == 1
    assert nightly._pending(r.wb, r.task).is_file()
