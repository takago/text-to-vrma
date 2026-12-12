# Text-to-VRMA — 姿勢制約対応Fork

[English](README_EN.md) | [本家のドキュメント](docs/upstream/INDEX.md)

本リポジトリは，[Kirakun0328氏によるText-to-VRMA](https://github.com/Kirakun0328/text-to-vrma)（v1.1.10）のForkです．本家の開発者，NVIDIA ARDYの開発チーム，関連技術の開発者の皆様に深く感謝いたします．

本Forkでは，オリジナルの機能に加え，以下の拡張を行っています．

- 開始姿勢（`initialPose`）・終了姿勢（`targetPose`）を指定したモーション生成
- NF4量子化テキストエンコーダによるVRAM消費量の削減
- Linuxサーバの一括インストールとsystemdによるサービス運用の自動化
- Docker Composeによるサーバ運用

[FusionVRM](https://github.com/takago/FusionVRM) などの外部アプリケーションからHTTP APIを通じて利用できます．

## 1．インストール（Docker Compose・推奨）

Linux，NVIDIAドライバ，NVIDIA Container Toolkit，Docker Compose 2.30以上，Gitが必要です．

```bash
cd ~
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
```

`.env` を作成します（トークンは自分で決めた十分に長い値に変更してください）．

```ini
HOST=0.0.0.0
PORT=8787
TEXT_TO_MOTION_API_TOKEN=YOUR_API_TOKEN
```

```bash
chmod 600 .env
docker compose up -d --build
docker compose logs -f
```

**Text-to-VRMAとARDYが同じコンテナ内で自動起動します．** 初回は依存ライブラリとモデルを取得します．モデルとPython環境は永続ボリュームに保存されます．ARDYは内部専用（127.0.0.1:2337）です．

別のPCからはサーバのIPアドレスを指定します．外部公開時の認証・接続制限・TLS等は利用者の責任で管理してください．ローカル専用なら `HOST=127.0.0.1` にします．既存のsystemd版を使っている場合は先に停止してください．Docker版はARDYのHTTP APIを主対象とし，GUI・Codex CLIは含みません．

## 2．動作確認

```bash
docker compose ps
```

コンテナが `healthy` になったら，`.env` の `TEXT_TO_MOTION_API_TOKEN` を確認し，以下の `YOUR_API_TOKEN` に設定します（実トークンは公開しないでください）．

```bash
curl --fail-with-body \
    http://127.0.0.1:8787/v1/motions \
    -H "Authorization: Bearer YOUR_API_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{
        "prompt": "笑いながら胸の前で腕を組む．",
        "engine": "ardy",
        "planner": "none",
        "format": "vrma",
        "duration": 3,
        "use_jev": false
    }' \
    -o test.vrma
```

成功したら `test.vrma` をFusionVRMなどで再生します．日本語入力には翻訳器が必要です．

## 3．姿勢制約付きモーションの生成

`initialPose` は開始姿勢，`targetPose` は終了姿勢を指定します（どちらも省略可能）．[サンプルJSON](examples/) を同梱しています．

| サンプル | 動作 |
|---|---|
| `arm-transition` | 右腕を下ろす |
| `A` | 仰向けから起き上がる（終了姿勢指定なし） |
| `B` | 仰向けから立位へ |
| `C` | うつ伏せから立位へ |

例：B.vrmaを生成する（リポジトリ直下で実行）．

```bash
curl --fail-with-body \
    http://127.0.0.1:8787/v1/motions \
    -H "Authorization: Bearer YOUR_API_TOKEN" \
    -H "Content-Type: application/json" \
    --data-binary @examples/B.request.json \
    -o B.vrma
```

A/Cもファイル名を変更するだけで生成できます．生成結果は毎回同じとは限りません．[姿勢制約APIの詳細](docs/pose-conditioned-motion.md)．

### Pythonによる生成・検証

A/B/Cはもともと `tools/pose-getup-test.py` で生成した試験例です．

```bash
python3 tools/pose-getup-test.py --token YOUR_API_TOKEN
```

処理の流れは次のとおりです．

1. Pythonで開始姿勢・終了姿勢を定義する（Aは終了姿勢なし）．
2. JSONを `/v1/motions` に送信し，ARDYでモーションを生成する．
3. 返されたモーションの開始・終了姿勢の誤差（ボーン回転・腰の位置）を検査する．
4. モーションデータを `/v1/vrma` に送信し，VRMAへ変換する．
5. リクエストJSON，モーションJSON，VRMAを `getup-tests/` に保存する．

Pythonは姿勢の定義・API呼び出し・検証を担当し，モーション自体はARDYが生成します．同梱のJSONを使えばcurlだけでも生成できます．

## 4．サービスの操作

```bash
docker compose ps
docker compose logs -f
docker compose stop
docker compose up -d
```

更新する場合は `git pull --ff-only` の後，`docker compose up -d --build` を実行します．`docker compose down` で停止・削除できます（モデルキャッシュは維持）．`down -v` はモデルとPython環境も削除します．

## 5．Dockerを使わない場合

従来のsystemdユーザサービス方式も利用できます．Docker版と同じポートで同時起動しないでください．

```bash
bash install.sh --host 0.0.0.0 --port 8787 --key YOUR_API_TOKEN
```

[詳細な導入手順](docs/fork-setup.md)を参照してください．

## 6．ライセンス・補足

本家の[MITライセンス](LICENSE)を維持しています．モデルなどの個別の条件は[第三者ライセンス情報](THIRD_PARTY_NOTICES.md)を参照してください．モデル重みは同梱していません．本家由来の機能は[本家の資料](docs/upstream/INDEX.md)を参照してください．

従来の改造環境ではNF4版とA/B/Cの起き上がり動作を実機確認済みです．公開用一括インストーラによる新規GPU環境での動作は未検証です．

Docker版のGPU実機試験は未実施です．
