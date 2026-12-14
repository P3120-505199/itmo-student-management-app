#!/usr/bin/env python3
"""Sanity check of the embedding service on Russian classifieds (text<->text and text<->photo).

Usage:
  python scripts/check_russian.py --url http://localhost:8000
  python scripts/check_russian.py --url http://localhost:8000 --cases my_cases.json

cases.json: {"ads":[{"id":"a1","text":"...","image":"path/to/photo.jpg"}],
             "queries":[{"q":"...","expected":"a1"}]}
`image` is optional. With photos, the script also runs text-query -> photo retrieval ("chat" recipe),
which is the cross-modal case the RAG page needs. Prints top-1 / top-3 hit rates and the similarity
matrix, so the result can be pasted into the report. It needs only the standard library.
"""
import argparse
import base64
import json
import urllib.request

DEFAULT = {
    "ads": [
        {"id": "stroller", "text": "Продам детскую коляску 2 в 1, состояние хорошее, 8000 руб, самовывоз Вязьма"},
        {"id": "sofa", "text": "Отдам диван угловой бесплатно, самовывоз, нужно разобрать"},
        {"id": "bike", "text": "Продаю горный велосипед Stels 26 колёса, алюминиевая рама, 12000"},
        {"id": "phone", "text": "iPhone 12 128 гб чёрный, батарея 86%, полный комплект, торг"},
        {"id": "kittens", "text": "Котята в добрые руки, 2 месяца, приучены к лотку"},
    ],
    "queries": [
        {"q": "где купить коляску для малыша", "expected": "stroller"},
        {"q": "есть ли мягкая мебель даром", "expected": "sofa"},
        {"q": "двухколёсный транспорт для гор", "expected": "bike"},
        {"q": "смартфон apple недорого", "expected": "phone"},
        {"q": "возьму кошку", "expected": "kittens"},
    ],
}


def post(url, payload):
    req = urllib.request.Request(url, data=json.dumps(payload).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=600) as resp:
        return json.load(resp)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def rank(scores, expected):
    order = sorted(scores, key=scores.get, reverse=True)
    return order.index(expected) + 1


def report(title, rows):
    top1 = sum(1 for r in rows if r == 1)
    top3 = sum(1 for r in rows if r <= 3)
    print(f"{title}: top-1 {top1}/{len(rows)}, top-3 {top3}/{len(rows)}, ranks={rows}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", default="http://localhost:8000")
    ap.add_argument("--cases")
    args = ap.parse_args()
    cases = json.load(open(args.cases, encoding="utf-8")) if args.cases else DEFAULT

    health = json.load(urllib.request.urlopen(args.url + "/health", timeout=30))
    print("model:", health)

    docs = post(args.url + "/embed/text", {"texts": [a["text"] for a in cases["ads"]], "role": "passage"})["embeddings"]
    text_vec = {a["id"]: v for a, v in zip(cases["ads"], docs)}

    # text query -> text ads: native recipe
    q_native = post(args.url + "/embed/text", {"texts": [c["q"] for c in cases["queries"]], "role": "query", "recipe": "native"})["embeddings"]
    rows = [rank({i: dot(q, v) for i, v in text_vec.items()}, c["expected"]) for q, c in zip(q_native, cases["queries"])]
    report("text query -> ad text", rows)

    with_img = [a for a in cases["ads"] if a.get("image")]
    if with_img:
        img_vec = {}
        for a in with_img:
            raw = base64.b64encode(open(a["image"], "rb").read()).decode()
            img_vec[a["id"]] = post(args.url + "/embed/image", {"image_b64": raw})["embedding"]
        # text query -> photos: "chat" recipe puts the query in the media subspace
        q_chat = post(args.url + "/embed/text", {"texts": [c["q"] for c in cases["queries"]], "role": "query", "recipe": "chat"})["embeddings"]
        rows = [rank({i: dot(q, v) for i, v in img_vec.items()}, c["expected"])
                for q, c in zip(q_chat, cases["queries"]) if c["expected"] in img_vec]
        report("text query -> photo", rows)
        # same item: ad text vs its own photo (are both modalities in one space?)
        same = [dot(text_vec[i], img_vec[i]) for i in img_vec]
        other = [dot(text_vec[i], img_vec[j]) for i in img_vec for j in img_vec if i != j]
        print(f"mean cos(ad text, own photo)={sum(same)/len(same):.3f}  vs other photos={sum(other)/max(len(other),1):.3f}")


if __name__ == "__main__":
    main()
