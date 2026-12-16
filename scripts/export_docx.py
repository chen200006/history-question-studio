# -*- coding: utf-8 -*-
"""导出试卷 Word（.docx）。用法：python export_docx.py input.json output.docx"""
import json
import sys
from docx import Document
from docx.shared import Pt, Cm, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn


def set_run(run, font="宋体", size=10.5, bold=False, color=None):
    run.font.name = font
    run._element.rPr.rFonts.set(qn("w:eastAsia"), font)
    run.font.size = Pt(size)
    run.font.bold = bold
    if color:
        run.font.color.rgb = RGBColor(*color)


def para(doc, text="", font="宋体", size=10.5, bold=False, align=None,
         space_before=0, space_after=4, indent=None, line=1.35):
    p = doc.add_paragraph()
    pf = p.paragraph_format
    pf.space_before = Pt(space_before)
    pf.space_after = Pt(space_after)
    pf.line_spacing = line
    if indent is not None:
        pf.first_line_indent = Cm(indent)
    if align == "center":
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    elif align == "right":
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    elif align == "justify":
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    if text:
        r = p.add_run(text)
        set_run(r, font, size, bold)
    return p


def source_lines(sources, with_urls=False):
    """试卷成品只输出文献/机构名称与引文，不放网址。"""
    out = []
    for s in sources or []:
        name = (s.get("name") or "").strip()
        quote = (s.get("quote") or "").strip()
        line = name
        if quote:
            line += "：“" + quote + "”"
        out.append(line)
    return out


def build(data, out_path):
    paper = data.get("paper") or {}
    cfg = data.get("config") or {}
    view = data.get("view") or "teacher"
    mcqs = paper.get("mcqs") or []
    essays = paper.get("essays") or []
    meta = paper.get("meta") or {}
    title = data.get("title") or paper.get("title") or "高中历史练习"

    doc = Document()
    sec = doc.sections[0]
    sec.page_width = Cm(21.0)
    sec.page_height = Cm(29.7)
    sec.left_margin = Cm(2.2)
    sec.right_margin = Cm(2.2)
    sec.top_margin = Cm(2.0)
    sec.bottom_margin = Cm(2.0)

    style = doc.styles["Normal"]
    style.font.name = "宋体"
    style.font.size = Pt(10.5)
    style.element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")

    suffix = "（教师卷）" if view == "teacher" else "（学生卷）"
    para(doc, title + suffix, "黑体", 16, True, "center", 0, 6)
    parts = []
    if meta.get("totalScore"):
        parts.append("满分 %s 分" % meta["totalScore"])
    if meta.get("duration"):
        parts.append("建议用时 %s 分钟" % meta["duration"])
    if meta.get("book"):
        parts.append("范围：" + str(meta["book"]) + (" " + str(meta["unit"]) if meta.get("unit") else ""))
    if meta.get("topic"):
        parts.append("主题：" + str(meta["topic"]))
    para(doc, "　·　".join(parts), "宋体", 9, False, "center", 0, 2)
    para(doc, "命题风格：%s　难度：%s" % (meta.get("style", "广东选择性考试风格"), meta.get("difficulty", "中等")),
         "宋体", 9, False, "center", 0, 8)

    # 一、选择题
    if mcqs:
        tscore = sum(int(q.get("score") or 0) for q in mcqs)
        para(doc, "一、选择题（本大题共 %d 小题，每小题 %d 分，共 %d 分。在每小题列出的四个选项中，只有一项是符合题目要求的）"
             % (len(mcqs), int(mcqs[0].get("score") or 3), tscore), "黑体", 11, True, None, 8, 4)
        for q in mcqs:
            no = q.get("number")
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(3)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.35
            r = p.add_run("%d. " % no)
            set_run(r, "宋体", 10.5, True)
            r2 = p.add_run((q.get("stem") or "").strip())
            set_run(r2, "宋体", 10.5)
            opts = q.get("options") or {}
            for k in ["A", "B", "C", "D"]:
                p2 = doc.add_paragraph()
                p2.paragraph_format.left_indent = Cm(0.74)
                p2.paragraph_format.space_after = Pt(1)
                p2.paragraph_format.line_spacing = 1.3
                r = p2.add_run("%s. %s" % (k, (opts.get(k) or "").strip()))
                set_run(r, "宋体", 10.5)

    # 二、非选择题
    if essays:
        escore = sum(int(q.get("score") or 0) for q in essays)
        para(doc, "二、非选择题（本大题共 %d 小题，共 %d 分）" % (len(essays), escore),
             "黑体", 11, True, None, 10, 4)
        for q in essays:
            no = q.get("number")
            head = "%d. " % no
            if q.get("title"):
                head += q["title"] + "（%s 分）" % q.get("score")
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(6)
            p.paragraph_format.space_after = Pt(2)
            r = p.add_run(head)
            set_run(r, "黑体", 11, True)
            for m in q.get("material") or []:
                label = (m.get("label") or "").strip()
                text = (m.get("text") or "").strip()
                p = doc.add_paragraph()
                p.paragraph_format.space_before = Pt(2)
                p.paragraph_format.space_after = Pt(1)
                p.paragraph_format.line_spacing = 1.35
                r = p.add_run(label + "　")
                set_run(r, "黑体", 10.5, False)
                r2 = p.add_run(text)
                set_run(r2, "楷体", 10.5)
                if m.get("source"):
                    para(doc, (m.get("source") or "").strip(), "宋体", 9, False, "right", 0, 2)
            for s in q.get("subquestions") or []:
                p = doc.add_paragraph()
                p.paragraph_format.space_before = Pt(2)
                p.paragraph_format.space_after = Pt(2)
                p.paragraph_format.line_spacing = 1.35
                r = p.add_run((s.get("no") or "") + " " + (s.get("stem") or "") + "（%s 分）" % s.get("score"))
                set_run(r, "宋体", 10.5)

    if view != "teacher":
        # 学生卷：仅给来源名称，便于溯源；不出现答案
        all_src = []
        for q in mcqs + essays:
            for s in q.get("sources") or []:
                nm = (s.get("name") or "").strip()
                if nm and nm not in all_src:
                    all_src.append(nm)
        if all_src:
            para(doc, "史料来源", "黑体", 11, True, None, 12, 4)
            for i, nm in enumerate(all_src, 1):
                para(doc, "%d. %s" % (i, nm), "宋体", 9, False, None, 0, 2)
        doc.save(out_path)
        return

    # 教师卷：答案与解析
    para(doc, "三、参考答案与评分标准", "黑体", 14, True, "center", 16, 6)
    if mcqs:
        para(doc, "（一）选择题", "黑体", 11, True, None, 6, 3)
        for q in mcqs:
            no = q.get("number")
            para(doc, "%d.【答案】%s" % (no, q.get("answer")), "宋体", 10.5, True, None, 4, 1)
            para(doc, "【解析】" + (q.get("analysis") or ""), "宋体", 10, False, "justify", 0, 1)
            extra = []
            if q.get("textbookPoint"):
                extra.append("教材落点：" + q["textbookPoint"])
            if q.get("period"):
                extra.append("时段：" + q["period"])
            if q.get("ability"):
                extra.append("能力：" + q["ability"])
            if q.get("difficulty"):
                extra.append("难度：" + q["difficulty"])
            if extra:
                para(doc, "【" + "　".join(extra) + "】", "宋体", 9, False, None, 0, 1)
            dt = q.get("distractorTypes") or {}
            if dt:
                para(doc, "干扰项设计：" + "；".join("%s—%s" % (k, dt.get(k, "")) for k in ["A", "B", "C", "D"]), "宋体", 9, False, None, 0, 2)
            for line in source_lines(q.get("sources"), True):
                para(doc, "史料来源：" + line, "宋体", 8.5, False, None, 0, 2)
    if essays:
        para(doc, "（二）非选择题", "黑体", 11, True, None, 8, 3)
        for q in essays:
            no = q.get("number")
            para(doc, "%d. %s（%s 分）" % (no, q.get("title") or "", q.get("score")), "黑体", 11, True, None, 6, 2)
            for s in q.get("subquestions") or []:
                para(doc, "%s %s（%s 分）" % (s.get("no") or "", s.get("stem") or "", s.get("score")), "宋体", 10, True, None, 3, 1)
                para(doc, "参考答案：" + (s.get("answer") or ""), "宋体", 10, False, "justify", 0, 1)
                if s.get("scoring"):
                    para(doc, "评分说明：" + s["scoring"], "宋体", 9, False, "justify", 0, 2)
            extra = []
            if q.get("textbookPoint"):
                extra.append("教材落点：" + q["textbookPoint"])
            if q.get("difficulty"):
                extra.append("难度：" + q["difficulty"])
            if extra:
                para(doc, "【" + "　".join(extra) + "】", "宋体", 9, False, None, 0, 2)
            for line in source_lines(q.get("sources"), True):
                para(doc, "史料来源：" + line, "宋体", 8.5, False, None, 0, 2)

    # 双向细目表
    rows = []
    for q in mcqs + essays:
        rows.append([
            str(q.get("number")),
            "选择题" if q in mcqs else "非选择题",
            (q.get("textbookPoint") or "")[:40],
            (q.get("period") or "")[:20],
            (q.get("ability") or "")[:16],
            (q.get("difficulty") or ""),
            str(q.get("score")),
        ])
    if rows:
        para(doc, "四、双向细目表", "黑体", 12, True, None, 12, 4)
        table = doc.add_table(rows=1, cols=7)
        table.style = "Table Grid"
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        headers = ["题号", "题型", "教材落点", "时段", "能力层级", "难度", "分值"]
        for i, h in enumerate(headers):
            c = table.rows[0].cells[i]
            c.text = ""
            r = c.paragraphs[0].add_run(h)
            set_run(r, "黑体", 8.5, True)
        for row in rows:
            cells = table.add_row().cells
            for i, val in enumerate(row):
                cells[i].text = ""
                r = cells[i].paragraphs[0].add_run(val)
                set_run(r, "宋体", 8)

    # 史料来源汇总
    para(doc, "五、史料来源（文字版）", "黑体", 12, True, None, 12, 4)
    n = 1
    for q in mcqs + essays:
        no = q.get("number")
        for s in q.get("sources") or []:
            nm = (s.get("name") or "").strip()
            qt = (s.get("quote") or "").strip()
            line = "%d. 第 %s 题：%s" % (n, no, nm)
            if qt:
                line += "（引文：“" + qt + "”）"
            para(doc, line, "宋体", 8.5, False, "justify", 0, 2)
            n += 1

    doc.save(out_path)


if __name__ == "__main__":
    if len(sys.argv) < 3:
        print("usage: export_docx.py input.json output.docx", file=sys.stderr)
        sys.exit(2)
    with open(sys.argv[1], "r", encoding="utf-8") as f:
        data = json.load(f)
    build(data, sys.argv[2])
    print("ok")