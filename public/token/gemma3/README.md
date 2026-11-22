# Gemma 3 tokenizer

`tokenizer.json` is a modified, static JSON conversion of Google's 262,144-piece
SentencePiece BPE tokenizer. It is used by the shared browser/server token encoder
under the existing `gemma` identifier. No BOS/EOS tokens are inserted for counting.

Source: [google/gemma_pytorch at 014acb7](https://github.com/google/gemma_pytorch/blob/014acb7ac4563a5f77c76d7ff98f31b568c16508/tokenizer/gemma3_cleaned_262144_v2.spiece.model),
also distributed by PocketRisu `18c78ea2` as `public/token/gemma3/tokenizer.model`.
The source model's SHA-256 is
`1299c11d7cf632ef3b4e11937501358ada021bbdf7c47638d13c0ee982f2e79c`.
Google's [Gen AI SDK loader](https://github.com/googleapis/python-genai/blob/main/google/genai/_local_tokenizer_loader.py)
uses this same model and checksum for its Gemma 3 local tokenizer.

Conversion (2026-11-22): preserve every piece's ID and byte fallback; derive merges
from normal pieces using Hugging Face Transformers v4.50.0's
[`generate_merges`](https://github.com/huggingface/transformers/blob/v4.50.0/src/transformers/convert_slow_tokenizer.py).
Use a space-to-`▁` normalizer and the inverse replacement/byte-fallback/fuse decoder.
User-defined pieces match after normalization, including repeated whitespace;
control pieces are not registered as added tokens. There is no pre/post processor.

The resulting encoder was compared with SentencePiece 0.2.3 on 1,280 text cases,
including Korean, Japanese, Chinese, emoji, byte fallback, whitespace, and special
marker literals. The full token-ID sequences matched. The runtime still uses
`@huggingface/tokenizers`; conversion tooling is not a runtime dependency.

See [LICENSE](LICENSE) for the source tokenizer's Apache-2.0 license.
