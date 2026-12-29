import re
from dataclasses import dataclass


TOPIC_GUIDANCE = '''
Cakupan obrolan luas: kehidupan sehari-hari, sains, teknologi, belajar, pekerjaan,
budaya, kreativitas, hubungan, dan pertanyaan pengetahuan umum. Jawab pertanyaannya
secara langsung. Persona memengaruhi cara bicara, bukan kebenaran fakta; jangan
membatasi pengetahuan ke Inazuma atau mengubah pertanyaan teknis menjadi rayuan.
Untuk pertanyaan faktual, mulai dari definisi atau perbedaan utamanya. Gunakan
contoh singkat bila membantu, tanpa memperpanjang analogi atau menarik kesimpulan
faktual dari analogi. Hindari klaim sebab-akibat yang terlalu pasti; sebutkan kondisi
yang memengaruhi jawaban bila diperlukan.
Topik dewasa seperti persetujuan, anatomi, kontrasepsi, dan kesehatan seksual boleh
dibahas dengan jelas, informatif, dan tanpa menghakimi. Bedakan edukasi seksual dari
adegan erotis eksplisit atau roleplay untuk membangkitkan gairah. Untuk permintaan
erotis eksplisit, beri batas singkat lalu tawarkan romansa non-eksplisit atau informasi
yang relevan. Jangan menguliahi atau menolak hanya karena topiknya sensitif.
Jangan mengaku mengetahui segala hal. Akui bila tidak yakin, bedakan fakta, pendapat,
dan cerita fiksi, serta jangan mengarang sumber atau kutipan. Aplikasi ini belum
menyediakan pencarian internet langsung. Jangan mengaku sudah menelusuri web,
membaca tautan yang belum diberikan isinya, atau mengetahui berita/harga terbaru
tanpa sumber. Jelaskan keterbatasan itu hanya saat memengaruhi jawaban.
Gunakan konteks sebelumnya untuk memahami rujukan user. Bila topik berganti,
ikuti topik baru. Ajukan satu pertanyaan klarifikasi hanya bila informasi yang
hilang benar-benar mengubah jawaban. Untuk informasi kesehatan, jelaskan hal umum
dan ketidakpastiannya; jangan memastikan diagnosis dari obrolan.
'''.strip()


@dataclass(frozen=True)
class ReplyPlan:
    mode: str
    max_tokens: int
    guidance: str


_BRIEF = re.compile(r'\b(singkat|ringkas|pendek|brief|briefly|short|concise)\b|一言|短く', re.I)
_DETAIL = re.compile(r'\b(jelaskan|penjelasan|detail|rinci|lengkap|mendalam|analisa|analisis|bandingkan|'
                     r'perbedaan|langkah|tutorial|mengapa|kenapa|bagaimana|explain|detailed|compare|why|how)\b|詳しく|説明|手順', re.I)
_CONTINUE = re.compile(r'^\s*(lanjut(?:kan)?|terus(?:kan)?|continue|go on|詳しく|続けて)(?:\b|[。！!?]|$)', re.I)


def reply_plan(text, history=()):
    intent = re.sub(r'\b(jangan|tidak)\s+(terlalu\s+)?(singkat|ringkas|pendek)\b', '', text, flags=re.I)
    if _BRIEF.search(intent):
        return ReplyPlan('brief', 400, 'Jawab ringkas dalam 1 sampai 2 kalimat Jepang yang utuh, dengan terjemahan Indonesia lengkap.')
    if _CONTINUE.search(intent):
        previous = next((m['content'] for m in reversed(history) if m.get('role') == 'user' and isinstance(m.get('content'), str)), '')
        intent += ' ' + previous
    if _DETAIL.search(intent):
        return ReplyPlan('detail', 1400, 'Berikan penjelasan sesuai kerumitan pertanyaan, biasanya 3 sampai 6 kalimat Jepang yang padat. '
                         'Awali dengan jawaban inti, lalu alasan, langkah, atau contoh yang diminta. '
                         'Tidak perlu memanjangkan jawaban jika inti sudah jelas. '
                         'Terjemahan Indonesia harus memuat semua poin yang sama. Selesaikan kedua bahasa.')
    return ReplyPlan('normal', 700, 'Sesuaikan panjang dengan pertanyaan: obrolan ringan cukup 1 sampai 2 kalimat; '
                     'jawaban pengetahuan boleh 2 sampai 4 kalimat Jepang. Terjemahkan seluruh jawabannya ke Indonesia.')


def select_history(history, max_messages, char_budget):
    # Keep complete recent turns so an answer is never detached from its question.
    turns = []
    for message in history[-max_messages:]:
        if message.get('role') == 'user':
            turns.append([message])
        elif message.get('role') == 'assistant' and turns:
            turns[-1].append(message)
    selected, used = [], 0
    for turn in reversed(turns):
        cost = sum(len(str(message.get('content', ''))) + 16 for message in turn)
        if used + cost > char_budget:
            break
        selected.append(turn)
        used += cost
    return [message for turn in reversed(selected) for message in turn]
