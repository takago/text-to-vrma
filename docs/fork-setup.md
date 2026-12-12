# Forkの導入と試験

本家 [Kirakun0328/text-to-vrma](https://github.com/Kirakun0328/text-to-vrma) v1.1.10 の拡張です．本家の機能・著作権表示を残しています．姿勢条件付きAPIは [仕様](pose-conditioned-motion.md) を参照してください．

## Linuxでのサーバ起動

Node.js 22，npm，Python環境を準備してください．既存の正常動作するARDY環境がある場合は再利用できます．新規環境では本家由来のインストーラを実行します（標準エンコーダも構築するため大容量のダウンロードが発生します）．

```bash
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
npm ci
bash tools/ardy-engine/install_linux.sh
```

NF4を使う場合は既存ARDY仮想環境に bitsandbytes が必要です．

```bash
ARDY_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/text-to-vrma/ardy-engine"
"$ARDY_ROOT/venv/bin/python" -m pip install bitsandbytes
```

`start.sh` はアップロードされた実機構成と同じくNF4を既定で選択します．NVIDIA CUDAが必要です．`ARDY_TEXT_ENCODER=standard bash start.sh` で標準エンコーダを選択できますが，この経路や新規インストールは本Forkの公開準備時には実機未検証です．標準エンコーダは既定でCPUを使用します．`TEXT_ENCODER_DEVICE` で変更できます．起動ディレクトリはスクリプトの位置に依存し，`ARDY_ROOT` / `HF_HOME` を環境変数で変更できます．

```bash
cp -n .env.example .env
chmod 600 .env
# 必要に応じて .env を編集する（公開しない）
bash start.sh
```

APIは既定で127.0.0.1:8787です．外部接続が必要な場合のみ `.env` の `HOST` と `TEXT_TO_MOTION_API_TOKEN` を設定してください．信頼できるネットワークに制限し，TLSを使用してください．ARDYの内部ポート2337は公開しないでください．

```bash
curl http://127.0.0.1:2337/health
```

## 姿勢制約の試験

APIキーをコマンド履歴に残さないように入力する例（Bearer認証が有効な場合のみ）．

```bash
read -rsp 'API token: ' TEXT_TO_MOTION_API_TOKEN; echo
export TEXT_TO_MOTION_API_TOKEN
python3 tools/pose-conditioned-smoke.py
python3 tools/pose-getup-test.py
unset TEXT_TO_MOTION_API_TOKEN
```

A（仰向け・目標なし），B（仰向け・立位目標），C（うつ伏せ・立位目標）のVRMAが生成されます．端点誤差だけでなく再生時の動作も確認してください．生成されたJSON・VRMAはGit管理対象外です．FusionVRM v0.22.6で利用できます．

## ライセンス

本家のMIT LICENSEおよび THIRD_PARTY_NOTICES.md を保持しています．NF4モデルは別途取得し，モデル重みは同梱しません．[NF4モデル配布元](https://huggingface.co/voxta/Llama-3-8B-LLM2Vec-ARDY-NF4) の条件も確認してください．
