import json

import pytest

from bilive.analysis import blind
from bilive.analysis.audience import checked_evidence, comparison_score, is_farewell, peak_evidence
from bilive.vendor.autoslice.mllm_sdk.mimo_video import candidate_request_body


def chat(*messages):
    return '\n'.join(f'{100 + i / 10:.2f}s {text}' for i, text in enumerate(messages))


@pytest.mark.parametrize('message', ['晚安！', '崽崽辛苦啦', '晚上见', '明天见', '打卡', '早上好'])
def test_only_count_unfiltered_reactions_inside_peak(message):
    raw = '99.99s 哈哈哈\n' + chat(*([message] * 5), '这个有意思') + '\n101.00s 哈哈哈'
    notes = peak_evidence(raw, '', 100, 101)
    assert '共6条' in notes and '打卡5条' in notes and '含笑声0条' in notes
    assert '问候或告别占多数' in notes
    assert '问候或告别占多数' not in peak_evidence(chat(message, *['哈哈哈哈'] * 5), '', 100, 101)


def test_digit_replies_require_nearby_request_for_test_hint():
    raw = chat('1', '11', '111', '１１１', '111111', '我也选这个')
    for asr in ['', '10.00–12.00s 测试一下', '95.00–96.00s 赞同的人选一']:
        assert '按要求配合' not in peak_evidence(raw, asr, 100, 101)
    assert '按要求配合' in peak_evidence(raw, '94.00–95.00s 来给我发个弹幕', 100, 101)
    assert not peak_evidence(raw, '', None, None)
    assert not peak_evidence(raw, '', 0, 20)


def test_voice_requests_and_earlier_effects_do_not_crowd_out_later_evidence():
    raw = '\n'.join([f'{t}s 早先的音效{t}' for t in range(80, 86)] + [
        '100s 申请外星人口音', '101s 这个颤音', '102s 这是什么动静', '108s 这是什么动静'])
    notes = peak_evidence(raw, '', 100, 102)
    assert '申请' not in notes and '101.00s 这个颤音' in notes and '102.00s 这是什么动静' in notes
    assert '转写空白不代表无声' in notes and '早先的音效80' not in notes
    assert '转写空白不代表无声' not in peak_evidence(raw, '', 100, 102, has_audio=False)
    assert '转写空白不代表无声' not in peak_evidence(chat('高音', '高音', '高音'), '', 100, 102)


def test_greetings_mixed_with_real_reactions_are_not_majority():
    text = chat(*(['晚安', '哈哈哈哈'] * 5))
    assert '问候或告别占多数' not in peak_evidence(text, '', 100, 101)


def test_farewell_and_reaction_distribution():
    replies = ['晚安'] * 8 + ['这首歌有什么故事吗', '晚安不是这首歌的歌名吗']
    assert is_farewell(replies)
    assert not is_farewell(['辛苦啦', '这是什么动静'])
    assert not is_farewell(['晚上好', '签到'])
    notes = peak_evidence(chat(*replies), '', 100, 101)
    assert '「晚安」×8' in notes and '原始计数' in notes
    assert comparison_score(['1'] * 50) < comparison_score(['哈哈哈', '？？？', '草'])


def test_unique_quoted_cue_reports_wrong_clock_without_changing_claim():
    transcript = '5.00–6.00s 怎么回事\n106.90–107.92s 然后我就被踹了\n111.00–112.00s 怎么回事'
    for at in ('66.90s', '01:06', '01:06-01:08主播说「我就点」，紧接着'):
        evidence = at + '「然后我就被踹了」'
        result = checked_evidence(evidence, transcript)
        assert result.startswith(evidence) and '106.90s' in result
    assert '106.90s' in checked_evidence('01:06-01:08说"我就点"，紧接着"然后我就被踹了"', transcript)
    for evidence in ('106.90s「然后我就被踹了」', '01:06「怎么回事」', '25s「不存在的句子」'):
        assert checked_evidence(evidence, transcript) == evidence


def test_anonymous_variant_preserves_reaction_counts_and_late_sound_clues():
    raw = chat('？？？', '？', 'kusa', '哈哈哈', '老板大气', '老板大气') + (
        '\n103.00s 谁家哨子在唱歌\n104.00s 谁家哨子在唱歌\n160.00s 另一段的高音')
    body = candidate_request_body('local-test', model='mimo-v2.6-flash', fps=1, media_resolution='default',
                                  artist='主播', danmaku_text=raw, candidate_duration=240,
                                  candidate_core_start=100, candidate_core_end=101)
    ctx = dict(artist='主播', candidate_duration=240, core_start=100, core_end=101,
               danmaku_text=raw, selected_chat='100.40s 老板大气')
    line = json.dumps(dict(body=body, custom_id='candidate-1'))
    other = json.loads(blind.variant(line, 'D', ctx))['body']
    for request in (body, other):
        prompt = request['messages'][1]['content'][1]['text']
        assert '含笑声2条，问号反应2条' in prompt
        assert 'peak_cause' in prompt and 'sound_check' in prompt
        assert '103.00s 谁家哨子在唱歌' in prompt
    assert '另一段的高音' not in prompt and prompt.count('谁家哨子在唱歌') == 1
    assert '100.00s ？？？' not in prompt


def test_text_review_does_not_borrow_reactions_or_original_conclusions():
    ctx = dict(artist='主播', guidance='', core_start=100, core_end=101,
               danmaku_text=chat(*['晚安'] * 10), selected_chat='100.00s 明天见',
               candidate_transcript='10.00–12.00s 先讲这个故事\n99.00–100.00s 早点休息')
    first = blind.reread_prompt(ctx, dict(span=[8, 17], title='标题诱导'))
    assert '标题诱导' not in first and '附近反应' not in first and '明天见' not in first
    later = blind.reread_prompt(ctx, dict(span=[92, 108]))
    assert '问候或告别占多数' in later and '明天见' in later
    assert '先讲这个故事' not in later and '不建议切片' in later
