"""Reuse pinned density, MiMo and ASR adapters; persist each review outcome."""
from __future__ import annotations

import json
import math
import xml.etree.ElementTree as ET
from bisect import bisect_left
from dataclasses import asdict
from pathlib import Path
import threading
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from functools import wraps

from bilive.domain.models import SubtitleLine, clamp_subtitle_times, segment_id_from_source_and_range
from bilive.media.finalize import PipelineError, ensure_raw_cut
from bilive.media.remux import _ffprobe_duration
from bilive.vendor.autoslice.burst_detector import detect_bursts
from bilive.worker.locks import LockUnavailable
from bilive.worker.timing import timed_stage


def read_danmaku(xml: Path) -> list[tuple[float, str]]:
    if not xml.is_file():
        raise PipelineError("danmaku XML missing")
    result = []
    for node in ET.parse(xml).getroot().iter("d"):
        ts = float(node.attrib["p"].split(",")[0])
        if not math.isfinite(ts) or ts < 0:
            raise PipelineError("invalid danmaku timestamp")
        result.append((ts, node.text or ""))
    return result


def _release_asr_after_task(method):
    """Keep the shared model for the whole task, including all candidate threads."""
    @wraps(method)
    def wrapped(self, *args, **kwargs):
        try:
            return method(self, *args, **kwargs)
        finally:
            if self.settings.multi_modal.unload_audio_model_after_analysis:
                from bilive.vendor.autoslice.mllm_sdk import audio_analyzer
                if not audio_analyzer.sharing_asr.get():
                    audio_analyzer.unload_asr_models()
    return wrapped


class AnalysisPipeline:
    def __init__(self, settings, workbench, finalizer, judge=None, transcribe=None, correct=None):
        self.settings, self.workbench, self.finalizer = settings, workbench, finalizer
        self.judge = judge or self._judge
        self.transcribe = transcribe or self._transcribe
        self.asr_lock = threading.Lock()
        self.encode_limit = threading.BoundedSemaphore(max(1, int(settings.mimo.encode_concurrency)))
        self.correct = correct or self._correct

    def _correct(self, segments, *, audio_source=None, start_seconds=None, duration_seconds=None, **kwargs):
        from bilive.vendor.autoslice.transcript_correct import correct_transcript_segments
        from bilive.vendor.autoslice.mllm_sdk.audio_analyzer import extract_audio, cleanup_audio
        audio = None
        try:
            if audio_source is not None:
                audio = extract_audio(str(audio_source), start_seconds=start_seconds, duration_seconds=duration_seconds)
                if not audio:
                    raise PipelineError('字幕校对音频提取失败')
            return correct_transcript_segments(segments, **kwargs, audio_path=audio, base_url=self.settings.mimo.base_url,
                                               model=self.settings.mimo.model, timeout=self.settings.mimo.timeout)
        finally:
            if audio:
                cleanup_audio(audio)

    def _correct_subtitle_lines(self, lines, *, artist, title, profile=None,
                                audio_source=None, start_seconds=None, duration_seconds=None):
        """Correction may change text only; rejected output leaves input untouched."""
        from bilive.vendor.autoslice.analysis_result import TranscriptSegment
        from bilive.lifecycle.profiles import subtitle_hotwords_for_profile
        timestamps = [(v.start, v.end) for v in lines]
        window = ({'audio_source': audio_source, 'start_seconds': start_seconds, 'duration_seconds': duration_seconds}
                  if audio_source is not None else {})
        corrected = self.correct([TranscriptSegment(v.start, v.end, v.text) for v in lines],
                                 artist=artist, title=title,
                                 hotwords=subtitle_hotwords_for_profile(profile or {}), **window)
        if (len(corrected) != len(lines) or any(
                (v.start, v.end) != stamp or not isinstance(v.text, str) or not v.text.strip()
                for stamp, v in zip(timestamps, corrected))):
            raise PipelineError('subtitle correction changed timestamps or cue count')
        return [SubtitleLine(v.index, c.start, c.end, c.text) for v, c in zip(lines, corrected)]

    def _judge(self, **kwargs):
        from bilive.vendor.autoslice.mllm_sdk.mimo_video import judge_candidate_clips_with_mimo, encode_video_for_mimo
        m = self.settings.mimo
        return judge_candidate_clips_with_mimo(**kwargs, base_url=m.base_url, model=m.model, fps=m.fps,
            media_resolution=m.media_resolution, timeout=m.timeout, max_base64_bytes=m.max_base64_bytes,
            encoder=lambda *args, **kw: encode_video_for_mimo(*args, **kw, semaphore=self.encode_limit))

    def _transcribe_for_profile(self, video, profile, **window):
        from bilive.lifecycle.profiles import subtitle_hotwords_for_profile
        names = subtitle_hotwords_for_profile(profile)
        if names:
            window['hotwords'] = names
        return self.transcribe(video, **window)

    def _transcribe(self, video: Path, *, hotwords=None, **window) -> dict:
        from bilive.vendor.autoslice.mllm_sdk.audio_analyzer import extract_audio, transcribe_audio_whisper
        sub = self.settings.subtitle
        from bilive.worker.preflight import cached_asr_model
        model_path = cached_asr_model(self.settings)
        extracted = extract_audio(str(video), **window)
        if not extracted:
            raise PipelineError('audio extraction failed')
        audio = Path(extracted)
        try:
            return transcribe_audio_whisper(str(audio), model_size=str(model_path), device=sub.asr_device,
                compute_type=sub.asr_compute_type, batch_size=sub.asr_batch, cpu_threads=sub.asr_cpu_threads,
                vad_filter=sub.asr_vad,engine=self.settings.multi_modal.whisper_engine,
                vad_min_silence_ms=self.settings.multi_modal.whisper_vad_min_silence_ms,
                vad_speech_pad_ms=self.settings.multi_modal.whisper_vad_speech_pad_ms,
                hotwords=', '.join(hotwords or []) or None)
        finally:
            audio.unlink(missing_ok=True)

    def generate_segment_metadata(self, job) -> dict:
        """Return a suggestion without writing metadata, subtitles, final media or approval."""
        from bilive.analysis.metadata import generate_metadata
        from bilive.lifecycle.profiles import profile_for_source
        from bilive.lifecycle.review import SourceReview
        from bilive.domain.models import task_id_from_source_relpath
        wb = self.workbench

        def read_current():
            s = wb.load(job.target)
            wb.check_revision(s, job.payload['revision'])
            wb.check_source_idle(s['source_relpath'])
            if s.get('publish_approval') or s.get('state') == 'dropped':
                raise PipelineError('当前片段受保护，不能生成文案建议')
            review = SourceReview(wb).load(task_id_from_source_relpath(s['source_relpath']))
            if review and review['review_state'] in {'review_complete', 'trash_pending'}:
                raise PipelineError('源录播审核已结束，不能生成文案建议')
            saved = wb.subtitles.load(job.target)
            if s.get('subtitles_revision') != s['revision'] or saved['revision'] != s['revision'] or not saved['lines']:
                raise PipelineError('请先保存当前片段的字幕，再生成文案建议')
            return s, saved['lines']

        with wb.lock():
            segment, lines = read_current()
            duration = segment['source_end'] - segment['source_start']
            clamp_subtitle_times([SubtitleLine(v['index'], v['start'], v['end'], v['text']) for v in lines], duration)
        profile = profile_for_source(wb.videos, segment['source_relpath'])
        m = self.settings.mimo
        metadata = generate_metadata(lines, artist=profile.get('display_name') or Path(segment['source_relpath']).parent.name,
                                     editorial_angle=segment.get('editorial_angle', ''),
                                     suggestion=segment.get('editorial_suggestion'),
                                     guidance=profile.get('approved_guidance', ''),
                                     duration=duration, model=m.model, base_url=m.base_url, timeout=m.timeout)
        with wb.lock():
            read_current()
        return {'ok': True, 'revision': job.payload['revision'], 'metadata': metadata}

    @_release_asr_after_task
    def transcribe_segment(self, job) -> dict:
        """Recognize only the saved range; return a draft without changing media or approval."""
        wb = self.workbench
        with wb.lock():
            s = wb.load(job.target)
            wb.check_revision(s, job.payload['revision'])
            wb.check_source_idle(s['source_relpath'])
            if s.get('publish_approval'):
                raise PipelineError('approved final is protected')
            source = wb.source(s['source_relpath'])
            start, end = s['source_start'], s['source_end']
        if end > _ffprobe_duration(source, []) + 0.01:
            raise PipelineError('range exceeds source duration')
        from bilive.lifecycle.profiles import profile_for_source
        profile = profile_for_source(wb.videos, s['source_relpath'])
        with self.asr_lock:
            transcript = self._transcribe_for_profile(source, profile,
                start_seconds=start, duration_seconds=end-start)
        if transcript.get('error'):
            raise PipelineError(f"本地字幕识别失败：{transcript['error']}")
        lines = []
        for value in transcript.get('segments', []):
            if (not isinstance(value.get('text'), str) or isinstance(value.get('start'), bool)
                    or isinstance(value.get('end'), bool)):
                raise PipelineError('invalid ASR cue')
            a, b = float(value['start']), float(value['end'])
            if (not all(math.isfinite(t) for t in (a, b))
                    or not 0 <= a < b <= end-start+0.01 or a >= end-start):
                raise ValueError('invalid ASR timestamps')
            text = value['text'].strip()
            # Whisper/normalization can leave blank cues amongst valid speech.
            # They are not subtitle rows and must not invalidate the whole draft.
            if not text:
                continue
            lines.append(SubtitleLine(len(lines)+1, a, b, text))
        if not lines:
            raise PipelineError('本地模型没有返回有效字幕，请重试或试听后手工添加字幕')
        clamp_subtitle_times(lines, end-start)
        correction = {'status': 'disabled', 'changed_lines': 0}
        if self.settings.subtitle.light_correct:
            try:
                corrected = self._correct_subtitle_lines(lines,
                    artist=profile.get('display_name') or Path(s['source_relpath']).parent.name,
                    title=s.get('title', ''), profile=profile, audio_source=source,
                    start_seconds=start, duration_seconds=end-start)
                changed = sum(a.text != b.text for a, b in zip(lines, corrected))
                lines = corrected
                correction = {'status': 'corrected' if changed else 'unchanged', 'changed_lines': changed}
            except Exception:
                correction = {'status': 'failed_original_retained', 'changed_lines': 0}
        with wb.lock():
            wb.check_revision(wb.load(job.target), job.payload['revision'])
        return {'ok': True, 'revision': job.payload['revision'], 'lines': [asdict(line) for line in lines],
                'correction': correction}

    def _recall(self, source_relpath, task_id):
        from bilive.analysis.audience import is_farewell
        source = self.workbench.source(source_relpath)
        duration = _ffprobe_duration(source, [])
        danmaku = read_danmaku(source.with_suffix(".xml"))
        b = self.settings.burst
        from bilive.lifecycle.profiles import profile_for_source
        profile = profile_for_source(self.workbench.videos, source_relpath)
        options = profile.get('default_slice_options', {})
        # 排名前排除开场和收尾，短录播每端最多去掉一成。弹幕时间仍相对完整录播。
        edge = min(600, int(duration / 10))
        ordered = sorted(danmaku, key=lambda row: row[0])
        times = [t for t, _ in ordered]
        def accept_peak(start, end):
            rows = ordered[bisect_left(times, start):bisect_left(times, end)]
            return not is_farewell([text.strip() for _, text in rows])

        bursts = detect_bursts(times, duration, burst_ratio=options.get('burst_ratio', b.ratio),
            burst_window=options.get('burst_window', b.window), context=options.get('burst_context', b.context),
            merge_gap=options.get('burst_merge_gap', b.merge_gap), top_n=options.get('burst_top_n', b.top_n),
            lag_seconds=b.lag, edge_seconds=edge, accept_peak=accept_peak)
        history = {"source_relpath":source_relpath, "candidates":[], "segments":[], "status":"processing"}
        bindings = []
        for event in bursts:
            candidate = self.workbench.artifacts / "candidates" / task_id / f"candidate-{round(event.start*1000)}-{round(event.end*1000)}.mp4"
            entry = {**asdict(event), "path":str(candidate), "state":"processing", "segments":[]}
            history["candidates"].append(entry)
            bindings.append((event, candidate, entry))
        return source, duration, danmaku, profile, history, bindings

    @_release_asr_after_task
    def run(self, source_relpath: str, task_id: str) -> dict:
        source, duration, danmaku, profile, history, bindings = self._recall(source_relpath, task_id)
        path = source.with_suffix(".mp4.task.json")
        self._save_history(path, history)
        progress_lock = threading.Lock()
        def save_progress():
            with progress_lock:
                self._save_history(path, history)
        with ThreadPoolExecutor(max_workers=max(1, int(self.settings.mimo.request_concurrency))) as pool:
            futures = [pool.submit(self._prepare, source, source_relpath, event, candidate, entry, danmaku, profile, save_progress)
                       for event, candidate, entry in bindings]
            prepared = [future.result() for future in futures]
        return self._apply_results(source_relpath, source, duration, history, bindings, prepared)

    @_release_asr_after_task
    def prepare_batch(self, source_relpath: str, task_id: str, folder: Path, *, blind=False) -> list[Path]:
        from bilive.analysis.batch_pipeline import prepare
        return prepare(self, source_relpath, task_id, folder, blind=blind)

    @_release_asr_after_task
    def apply_batch(self, source_relpath: str, task_id: str, folder: Path, results: dict) -> dict:
        from bilive.analysis.batch_pipeline import apply
        return apply(self, source_relpath, task_id, folder, results)

    def _apply_results(self, source_relpath, source, duration, history, bindings, prepared):
        from bilive.vendor.clip_rules import _mark_cross_candidate_duplicates
        path = source.with_suffix('.mp4.task.json')
        items = [(i, SimpleNamespace(context_start=event.start, context_end=event.end), result)
                 for i, ((event, _, _), result) in enumerate(zip(bindings, prepared))]
        _mark_cross_candidate_duplicates(items, source_relpath, self._quality_review)
        ordered = sorted(zip(bindings, prepared), key=lambda pair:
            not any(r.judge_status == 'keep' and r.retain_recommendation for r in pair[1].get('results') or []))
        for (event, candidate, entry), prepared_result in ordered:
            if entry.get('batch_applied'):
                continue
            results = prepared_result.get('results', [])
            entry['judgments'] = [asdict(r) for r in results or []]
            if 'usage' in prepared_result:
                entry['token_usage'] = prepared_result['usage']
            if prepared_result.get('error'):
                entry.update(state='failed', reason=prepared_result['error'])
            else:
                try:
                    if not results:
                        raw = getattr(results, 'raw_response', None)
                        if raw:
                            entry.update(state='empty', reason=getattr(results, 'empty_reason', '') or 'AI 未选出达标片段',
                                         raw_model_response=raw)
                        else:
                            entry.update(state='review', reason='empty judgment requires manual review')
                    for result in sorted(results, key=lambda r:not (r.judge_status == 'keep' and r.retain_recommendation)):
                        self._result(result, source_relpath, source, event, candidate, entry, history,
                                     prepared_result.get('transcript'), duration)
                    if (len(results) == 1 and results[0].judge_status == 'drop'
                            and not results[0].retain_recommendation
                            and results[0].raw_model_response.get('decision') == 'drop'
                            and entry['state'] != 'review'):
                        entry['state'] = 'drop'
                        candidate.unlink(missing_ok=True)
                    elif results and entry['state'] != 'review':
                        entry['state'] = 'reviewed'
                except LockUnavailable:
                    if 'batch_run' in history:
                        raise
                    entry.update(state='failed', reason='LockUnavailable')
                except Exception as exc:
                    entry.update(state='failed', reason=type(exc).__name__)
            if 'batch_run' in history:
                entry['batch_applied'] = True
            self._save_history(path, history)
        history['status'] = 'done'
        if 'batch_run' in history:
            history['batch_stage'] = 'completed'
            history['batch_message'] = '批量结果已回填'
        history['requires_source_review'] = not bindings or any(c['state'] in {'failed','review'} for c in history['candidates'])
        self._save_history(path, history)
        return self._analysis_summary(history)

    @staticmethod
    def _analysis_summary(history):
        summary = {'ok': True, 'candidates': len(history['candidates']), 'segments': history['segments'],
                   'requires_source_review': history['requires_source_review']}
        if 'batch_run' in history:
            summary['failed_candidates'] = sum(c['state'] == 'failed' for c in history['candidates'])
        return summary

    def _prepare(self, source, rel, event, candidate, entry, danmaku, profile, on_progress=None, *, build_line=None):
        import time
        started = time.perf_counter()
        try:
            with timed_stage(entry,'candidate_cut',on_progress):
                ensure_raw_cut(source, candidate, event.start, event.end, [])
            transcript = None
            if self.settings.analysis.pre_judge_asr:
                try:
                    with timed_stage(entry,'auxiliary_asr',on_progress), self.asr_lock:
                        transcript = self._transcribe_for_profile(candidate, profile)
                    segments = transcript.get('segments', [])
                    if transcript.get('error') or not any(isinstance(v.get('text'),str) and v['text'].strip() for v in segments) or any(
                            not isinstance(v.get('text'),str)
                            or not all(math.isfinite(float(v[k])) for k in ('start','end'))
                            or not 0 <= float(v['start']) < float(v['end']) <= event.end-event.start+0.01
                            for v in segments):
                        raise PipelineError('pre-judge ASR is not reusable')
                except Exception:
                    transcript = None
                    entry['pre_asr_failed'] = True
                    entry['timings']['auxiliary_asr']['status'] = 'failed'
            with timed_stage(entry,'batch_encode' if build_line else 'judgment',on_progress):
                judge = build_line or self.judge
                results = judge(video_path=str(candidate),artist=profile.get('display_name') or Path(rel).parent.name,
                guidance=str(profile.get('approved_guidance',''))[:2000],
                danmaku_text='\n'.join(f'{t-event.start:.2f}s {text}' for t,text in danmaku if event.start <= t <= event.end),
                candidate_duration=event.end-event.start,candidate_start=event.start,
                candidate_core_start=event.burst_start-event.start,candidate_core_end=event.burst_end-event.start,
                candidate_transcript=self._judge_transcript(transcript))
            return {'results':results,'transcript':transcript}
        except Exception as exc:
            if build_line:
                from bilive.config.secrets import redact
                return {'error': redact(str(exc))[:500] or type(exc).__name__}
            return {'error':type(exc).__name__}
        finally:
            entry['prepare_ms'] = round((time.perf_counter()-started)*1000)

    def _judge_transcript(self, transcript):
        """Keep complete timestamped cues within the auxiliary prompt budget."""
        cues = []
        remaining = self.settings.analysis.asr_prompt_max_chars
        for segment in (transcript or {}).get('segments', []):
            if not segment['text'].strip():
                continue
            cue = f"{segment['start']:.2f}–{segment['end']:.2f}s {segment['text'].strip()}"
            cost = len(cue) + bool(cues)
            if cost > remaining:
                break
            cues.append(cue)
            remaining -= cost
        return '\n'.join(cues)

    def _quality_review(self, result):
        quality = (result.quality_score,result.completeness_score,result.confidence)
        passes = all(isinstance(v,(int,float)) and not isinstance(v,bool) and math.isfinite(v) and 0 <= v <= 1 for v in quality)
        passes = passes and self.settings.quality.all_pass(*quality)
        if result.judge_status == 'keep' and not passes:
            result.judge_status = 'review'
            result.retain_recommendation = False
            result.judge_error = 'missing or below-threshold quality scores'
            return True
        return False

    @_release_asr_after_task
    def retry_judge(self, job):
        from bilive.lifecycle.profiles import profile_for_source
        from bilive.domain.models import task_id_from_source_relpath
        with self.workbench.lock():
            s = self.workbench.load(job.target)
            self.workbench.check_revision(s, job.payload['revision'])
            if s.get('publish_approval'):
                raise PipelineError('approved final is protected')
            rel = s['source_relpath']
            source = self.workbench.source(rel)
            candidate = Path(s.get('candidate_path','')).resolve()
            root = (self.workbench.artifacts / 'candidates' / task_id_from_source_relpath(rel)).resolve()
            if not candidate.is_relative_to(root) or candidate.suffix != '.mp4' or not candidate.is_file():
                raise PipelineError('original candidate unavailable or outside source scope')
            start,end = float(s['candidate_start']),float(s['candidate_end'])
            if not all(math.isfinite(t) for t in (start,end)) or start < 0 or end <= start:
                raise PipelineError('invalid candidate interval')
            profile = profile_for_source(self.workbench.videos,rel)
            event = SimpleNamespace(start=start,end=end,burst_start=s['core_start'],burst_end=s['core_end'])
            entry = {}
        prepared = self._prepare(source,rel,event,candidate,entry,read_danmaku(source.with_suffix('.xml')),profile)
        if prepared.get('error'):
            raise PipelineError('candidate rejudgment failed: '+prepared['error'])
        results = prepared.get('results') or []
        for result in results:
            self._quality_review(result)
            trim = result.suggested_trim
            if trim and (not all(isinstance(t,(int,float)) and math.isfinite(t) for t in (trim.trim_start,trim.trim_end))
                         or not 0 <= trim.trim_start < trim.trim_end <= end-start+0.01):
                result.judge_status = 'review'
                result.retain_recommendation = False
                result.judge_error = 'invalid judgment range'
        record = {'job_id':job.job_id,'segment_id':s['segment_id'],'revision':s['revision'],
                  'candidate_start':start,'candidate_end':end,'results':[asdict(r) for r in results],
                  'empty_requires_review':not results,'pre_asr_failed':entry.get('pre_asr_failed',False)}
        record_path = self.workbench.artifacts / 'rejudgments' / f'{job.job_id}.json'
        record_path.parent.mkdir(parents=True,exist_ok=True)
        self._save_history(record_path,record)
        # Rejudgment provides new evidence. Applying a range still uses the
        # explicit manual-edit path; existing subtitles/finals stay versioned.
        with self.workbench.lock():
            s = self.workbench.load(job.target)
            self.workbench.check_revision(s, job.payload['revision'])
            s['latest_rejudgment'] = json.loads(record_path.read_text(encoding='utf-8'))
            for result in results:
                plan = self._editorial_suggestion(result, start, s['source_start'], s['source_end'])
                if plan:
                    s['editorial_suggestion'] = plan
                    break
            self.workbench.save(s)
            return {'ok':True,'result_count':len(results),'requires_manual_application':True}

    @staticmethod
    def _save_history(path: Path, value: dict):
        def finite(item):
            if isinstance(item,float) and not math.isfinite(item):
                return None
            if isinstance(item,dict):
                return {k:finite(v) for k,v in item.items()}
            if isinstance(item,list):
                return [finite(v) for v in item]
            return item
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(finite(value), ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
        tmp.replace(path)

    @staticmethod
    def _editorial_suggestion(result, origin, start, end):
        raw = getattr(result, 'editorial_suggestion', None)
        if not raw or result.judge_status not in {'keep', 'review'}:
            return None
        times = [raw.get(key) for key in ('start', 'end', 'frame')]
        if not all(type(t) in (int, float) and math.isfinite(t) for t in times):
            return None
        a, b, frame = (origin + t for t in times)
        if not (start <= a < b <= end and start <= frame < end):
            return None
        text = {}
        for key, limit in [('angle', 240), ('evidence', 500), ('caption', 32)]:
            value = raw.get(key, '')
            if not isinstance(value, str) or len(value) > limit or (key != 'caption' and not value.strip()):
                return None
            text[key] = value.strip()
        return {**text, 'start': a, 'end': b, 'frame': frame}

    def _result(self, result, rel, source, event, candidate, entry, history, pre_asr, duration):
        trim = result.suggested_trim
        start = event.start + (trim.trim_start if trim else 0)
        end = event.start + (trim.trim_end if trim else event.end-event.start)
        if not all(math.isfinite(t) for t in (start,end)) or start < event.start or end > event.end+0.01 or end <= start:
            entry.update(state="review", reason="invalid judgment range")
            return
        sid = segment_id_from_source_and_range(rel, round(start*1000), round(end*1000))
        with self.workbench.segment_lock(sid):
            return self._persist_result(sid, start, end, result, rel, source, event,
                                        candidate, entry, history, pre_asr, duration)

    def _persist_result(self, sid, start, end, result, rel, source, event,
                        candidate, entry, history, pre_asr, duration):
        if sid not in entry['segments']:
            entry["segments"].append(sid)
        batch_origin = f"{history['batch_run']}/{entry['custom_id']}" if 'batch_run' in history else None
        previous = None
        duplicate = any(s['segment_id'] != sid and abs(s["source_start"]-start) < 0.5 and abs(s["source_end"]-end) < 0.5
                        for s in self.workbench.list(rel))
        if (self.workbench.root / f"{sid}.json").exists():
            previous = self.workbench.load(sid)
            if not batch_origin or previous.get('batch_origin') != batch_origin:
                entry.update(state='review', reason='existing segment preserved; duplicate requires review')
                return
            # A shutdown can happen after the segment save and before the candidate checkpoint.
            if sid not in history['segments']:
                history['segments'].append(sid)
            manually_edited = (previous['revision'] != 1 or previous.get('human_reviewed')
                               or previous.get('editorial_history') or previous.get('publish_approval'))
            if not previous.get('batch_incomplete') or manually_edited:
                if previous['state'] == 'needs_review':
                    entry['state'] = 'review'
                return
        quality = (result.quality_score, result.completeness_score, result.confidence)
        keep = result.judge_status == "keep" and result.retain_recommendation
        passes = all(isinstance(v, (int,float)) and math.isfinite(v) for v in quality) and self.settings.quality.all_pass(*quality)
        decision = "drop" if result.judge_status == "drop" else ("judge_failed" if result.judge_status == "judge_failed" else ("keep" if keep and passes and not duplicate else "review"))
        s = {"segment_id":sid,"source_relpath":rel,"source_start":start,"source_end":end,
             "title":result.title,"description":result.description,"tags":result.tags,
             "note":result.quality_reason,"decision":decision,"revision":1,"state":"needs_review",
             "subtitles_revision":None,"final_path":None,"final_revision":None,"publish_approval":False,
             "quality_score":quality[0] if isinstance(quality[0],(int,float)) and math.isfinite(quality[0]) else None,
             "completeness_score":quality[1] if isinstance(quality[1],(int,float)) and math.isfinite(quality[1]) else None,
             "confidence":quality[2] if isinstance(quality[2],(int,float)) and math.isfinite(quality[2]) else None,
             "candidate_path":str(candidate),"content_type":result.content_type,"clip_type":result.clip_type}
        plan = self._editorial_suggestion(result, event.start, start, end)
        if plan:
            if plan.get('evidence') and pre_asr:
                from bilive.analysis.audience import checked_evidence
                plan['evidence'] = checked_evidence(plan['evidence'], self._judge_transcript(pre_asr))
            s['editorial_suggestion'] = plan
        s.update(candidate_start=event.start,candidate_end=event.end,core_start=event.burst_start,core_end=event.burst_end,
                 original_source_start=start,original_source_end=end,
                 duplicate_of=getattr(result,'duplicate_of',None),duplicate_reason=getattr(result,'duplicate_reason',None))
        from bilive.lifecycle.profiles import profile_for_source
        profile = profile_for_source(self.workbench.videos, rel)
        from bilive.media.publication import defaults_for_segment, stage_render
        s.update(defaults_for_segment(self.workbench, rel, result.title, result.description, result.tags, self.settings))
        default_style = (self.workbench.current_default_style() if self.workbench.default_style_provider
                         else self.settings.subtitle_style())
        s['subtitle_style'] = {**default_style,**profile.get('default_subtitle_style', {})}
        if previous is not None:
            s = previous
        if batch_origin:
            s.update(batch_origin=batch_origin, batch_incomplete=True)
        self.workbench.save(s)
        if sid not in history['segments']:
            history["segments"].append(sid)
        sidecar = self.finalizer.artifact_paths(sid)["meta"].with_name("analysis_sidecar.json")
        sidecar.parent.mkdir(parents=True,exist_ok=True)
        result.candidate_start,result.candidate_end = event.start,event.end
        result.core_start,result.core_end = event.burst_start,event.burst_end
        result.source_start,result.source_end = start,end
        self._save_history(sidecar, asdict(result))
        if not keep or not passes or duplicate:
            if decision != "drop":
                entry["state"] = "review"
            if batch_origin:
                s.pop('batch_incomplete')
                self.workbench.save(s)
            return
        try:
            # Formal transcription uses the actual selected source range;
            # candidate timestamps are never treated as segment timestamps.
            if previous is not None and s.get('subtitles_revision') == 1:
                saved = self.workbench.subtitles.load(sid)
                if saved['revision'] != 1 or not saved['lines']:
                    raise PipelineError('批量成片上次保存的字幕版本不匹配')
                start, end, alignment = s['source_start'], s['source_end'], s['alignment']
                lines = [SubtitleLine(**line) for line in saved['lines']]
            else:
                s['processing_stage'] = 'formal_asr'
                with timed_stage(s,'formal_asr'):
                    start, end, lines, alignment = self._formal_subtitles(source, sid, start, end, duration, event, pre_asr,
                                                                        profile=profile)
                if self.settings.subtitle.light_correct:
                    try:
                        with timed_stage(s,'correction'):
                            lines = self._correct_subtitle_lines(lines,
                                artist=profile.get('display_name') or Path(rel).parent.name, title=result.title, profile=profile,
                                audio_source=source, start_seconds=start, duration_seconds=end-start)
                        alignment['correction'] = 'completed'
                    except Exception:
                        alignment['correction'] = 'failed_original_retained'
                        s['timings']['correction']['status'] = 'failed'
            s.update(source_start=start,source_end=end,alignment=alignment)
            if plan and not self._editorial_suggestion(result, event.start, start, end):
                s.pop('editorial_suggestion', None)
            from bilive.vendor.autoslice.analysis_result import TranscriptSegment
            result.source_start,result.source_end = start,end
            result.transcript_segments = [TranscriptSegment(v.start,v.end,v.text) for v in lines]
            result.transcript = ' '.join(v.text for v in lines)
            s['processing_stage'] = 'subtitles_save'
            with timed_stage(s,'subtitles_save'):
                self.workbench.subtitles.save(sid,end-start,lines,1)
            s["subtitles_revision"] = 1
            self.workbench.save(s)
            from bilive.vendor.clip_rules import _intervals_are_duplicate, _text_similarity
            aligned_duplicate = next((other for other in self.workbench.list(rel)
                if other['segment_id'] != sid and other.get('final_path')
                and _intervals_are_duplicate({'start':start,'end':end},
                    {'start':other['source_start'],'end':other['source_end']})
                and _text_similarity(result.topic_summary or result.title,other.get('topic_summary') or other.get('title')) >= .50),None)
            if aligned_duplicate:
                s.update(decision='review',state='needs_review',processing_stage='duplicate_review',
                         duplicate_of=aligned_duplicate['segment_id'],duplicate_reason='duplicate after ASR alignment')
                entry['state'] = 'review'
                s.pop('batch_incomplete', None)
                self.workbench.save(s)
                self._save_history(sidecar,{**asdict(result),'alignment':alignment,
                    'duplicate_of':s['duplicate_of'],'duplicate_reason':s['duplicate_reason']})
                return
            s['processing_stage'] = 'finalize'
            with timed_stage(s,'finalize'):
                final = self.finalizer.finalize(sid,rel,start,end,1)
            s.update(generated_path=final.final_path, processing_stage='stage')
            with timed_stage(s,'stage'):
                stage_render(self.workbench.uploads, s, final.final_path)
            s['processing_stage'] = 'completed'
        except Exception as exc:
            from bilive.config.secrets import redact
            s.update(state="needs_review", processing_error=type(exc).__name__, processing_error_detail=redact(str(exc)))
            entry["state"] = "review"
        self._save_history(sidecar,{**asdict(result),'alignment':s.get('alignment'),
            'processing_stage':s.get('processing_stage'),'processing_error':s.get('processing_error'),
            'processing_error_detail':s.get('processing_error_detail'),
            'timings':s.get('timings',{}),
            'duplicate_of':s.get('duplicate_of'),'duplicate_reason':s.get('duplicate_reason')})
        s.pop('batch_incomplete', None)
        self.workbench.save(s)

    def _formal_subtitles(self, source, sid, start, end, duration, event, pre_asr, *, profile=None):
        from bilive.vendor.clip_rules import snap_trim_to_segments, _slice_segments_to_trim
        from bilive.vendor.autoslice.analysis_result import TranscriptSegment, TrimSuggestion
        padding = max(0.0, float(self.settings.subtitle.padding))
        window_start, window_end = max(0.0,start-padding), min(duration,end+padding)
        if pre_asr and event.start <= window_start and event.end >= window_end:
            transcript, origin, window_duration = pre_asr, event.start, event.end-event.start
        else:
            with self.asr_lock:
                transcript = self._transcribe_for_profile(source, profile or {},
                    start_seconds=window_start, duration_seconds=window_end-window_start)
            origin, window_duration = window_start, window_end-window_start
        segments = []
        if transcript.get('error'):
            raise PipelineError(f"本地字幕识别失败：{transcript['error']}")
        for value in transcript.get('segments', []):
            if not isinstance(value.get('text'),str) or isinstance(value.get('start'),bool) or isinstance(value.get('end'),bool):
                raise PipelineError('invalid formal ASR cue')
            a,b,text = float(value['start']),float(value['end']),str(value['text']).strip()
            if not all(math.isfinite(t) for t in (a,b)) or a < 0 or b <= a or b > window_duration+0.01:
                raise PipelineError('invalid formal ASR timestamps')
            if not text:
                continue
            segments.append(TranscriptSegment(origin+a,origin+min(b,window_duration),text))
        if not segments:
            raise PipelineError('本地模型没有返回有效字幕，请重试或试听后手工添加字幕')
        snapped = TrimSuggestion(start,end,'selected source range')
        if self.settings.subtitle.snap_enabled:
            snapped = snap_trim_to_segments(snapped,segments,max(0.0,float(self.settings.subtitle.snap_tolerance)),
                                            outward_only=True)
        if not (0 <= snapped.trim_start < snapped.trim_end <= duration):
            raise PipelineError('invalid snapped source range')
        _, sliced = _slice_segments_to_trim(segments, snapped)
        if not sliced:
            raise PipelineError('formal ASR has no speech in selected range')
        lines = [SubtitleLine(i+1,v.start,v.end,v.text) for i,v in enumerate(sliced)]
        return snapped.trim_start, snapped.trim_end, lines, {'asr_origin':origin,'asr_duration':window_duration,
            'padding':padding,'snap_tolerance':self.settings.subtitle.snap_tolerance,
            'original_start':start,'original_end':end,'source_start':snapped.trim_start,'source_end':snapped.trim_end}
