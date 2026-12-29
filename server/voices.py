import json
from functools import lru_cache

from config import CONFIG, ROOT, root_path

STYLES = {
    'neutral': {'speed': 1.0, 'temperature': 0.75, 'gesture': 'none'},
    'warm': {'speed': 1.02, 'temperature': 0.8, 'gesture': 'nod'},
    'gentle': {'speed': 0.96, 'temperature': 0.7, 'gesture': 'tilt'},
    'curious': {'speed': 1.03, 'temperature': 0.8, 'gesture': 'tilt'},
    'playful': {'speed': 1.05, 'temperature': 0.85, 'gesture': 'nod'},
    'serious': {'speed': 0.98, 'temperature': 0.7, 'gesture': 'none'},
}


def profiles():
    path = ROOT / 'voice_profiles.json'
    if path.is_file():
        return json.loads(path.read_text(encoding='utf-8'))
    return {'shogun': {'label': 'Raiden Shogun · Jepang', **CONFIG.get('sovits', {})}}


def voice_profile(voice_id):
    profile = profiles().get(voice_id)
    if not profile:
        raise ValueError('Pilihan suara tidak dikenal.')
    if not root_path(profile.get('ref_audio_path', '')).is_file():
        raise ValueError('Referensi suara belum tersedia.')
    return profile


def public_profiles():
    return [{'id': key, 'label': value['label'],
             'available': root_path(value.get('ref_audio_path', '')).is_file(),
             'styles': list(STYLES)} for key, value in profiles().items()]


@lru_cache(maxsize=1)
def _reader():
    try:
        import pykakasi
        return pykakasi.kakasi()
    except ImportError:
        return None


VOWELS = {}
for vowel, chars in [('aa', 'あかさたなはまやらわがざだばぱぁゃゎ'),
                     ('ih', 'いきしちにひみりぎじぢびぴぃ'),
                     ('ou', 'うくすつぬふむゆるぐずづぶぷぅゅゔ'),
                     ('ee', 'えけせてねへめれげぜでべぺぇ'),
                     ('oh', 'おこそとのほもよろをごぞどぼぽぉょ')]:
    for char in chars:
        VOWELS[char] = vowel


def kana_vowel_sequence(text):
    reader = _reader()
    if reader:
        text = ''.join(part['hira'] for part in reader.convert(text))
    text = ''.join(chr(ord(ch) - 0x60) if '\u30a1' <= ch <= '\u30f6' else ch for ch in text)
    result = []
    for char in text:
        if char in VOWELS:
            if char in 'ゃゅょぁぃぅぇぉ' and result:
                result[-1] = VOWELS[char]
            else:
                result.append(VOWELS[char])
        elif char == 'ー' and result:
            result.append(result[-1])
        elif char in 'んっ、。！？!?':
            result.append('sil')
    return result
