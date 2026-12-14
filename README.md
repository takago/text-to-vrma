# Text-to-VRMA — 姿勢制約対応Fork

[English](README_EN.md) | [本家のドキュメント](docs/upstream/INDEX.md)

本リポジトリは，[Kirakun0328氏によるText-to-VRMA](https://github.com/Kirakun0328/text-to-vrma)（v1.1.10）のForkです．本家の開発者，NVIDIA ARDYの開発チーム，関連技術の開発者の皆様に深く感謝いたします．

本Forkでは，オリジナルの機能に加え，以下の拡張を行っています．

- 開始姿勢（`initialPose`）・終了姿勢（`targetPose`）を指定したモーション生成
- NF4量子化テキストエンコーダによるVRAM消費量の削減
- Linuxサーバの一括インストールとsystemdによるサービス運用の自動化
- Docker Composeによるサーバ運用
- [ARDYの高速化と逐次配信](#ardyの高速化と逐次配信)

[FusionVRM](https://github.com/takago/FusionVRM) などの外部アプリケーションからHTTP APIを通じて利用できます．

### 複数GPUでの動作

LinuxとDockerでは，LLM2Vecに明示したデバイスを推論時にも使います．NF4版はコンテナ内の `cuda:0` に読み込みます．複数GPUが見えていても，文章を処理するたびに別のGPUへモデルを移すことはありません．デバイス未指定の呼び出しはARDYの既定動作を維持します．

Linuxインストール時と `start.sh` 実行時に，ARDYの作業コピー内の `ardy/model/llm2vec/llm2vec.py` を更新します．既存のDockerボリュームはそのまま使えます．対応するソースはARDYのコミット `693f74d` のものです．内容が異なる場合は上書きせず停止します．独自に編集した場合は差分を確認してください．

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

### 複数の動作を1本のVRMAにまとめる

Node.jsとPythonの両方を更新して再起動してください．以下の例では，前進（3秒），立ち止まって右手を振る（3秒），お辞儀（2秒），直立（2秒）を合計10秒のVRMAにまとめます．`YOUR_API_TOKEN` はお使いのトークンに置き換えてください．

#### 生成履歴を引き継ぐ（推奨）

```bash
curl --fail-with-body \
    http://127.0.0.1:8787/v1/motions \
    -H "Authorization: Bearer YOUR_API_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{
        "engine": "ardy",
        "planner": "none",
        "format": "vrma",
        "use_jev": false,
        "continuous": true,
        "segments": [
            {"text": "Walk forward", "duration": 3},
            {"text": "Stop and wave the right hand", "duration": 3},
            {"text": "Bow politely", "duration": 2},
            {"text": "Stand upright", "duration": 2}
        ]
    }' \
    -o sequence-true.vrma
```

#### 各動作を独立生成して接続する（比較用）

```bash
curl --fail-with-body \
    http://127.0.0.1:8787/v1/motions \
    -H "Authorization: Bearer YOUR_API_TOKEN" \
    -H "Content-Type: application/json" \
    -d '{
        "engine": "ardy",
        "planner": "none",
        "format": "vrma",
        "use_jev": false,
        "continuous": false,
        "segments": [
            {"text": "Walk forward", "duration": 3},
            {"text": "Stop and wave the right hand", "duration": 3},
            {"text": "Bow politely", "duration": 2},
            {"text": "Stand upright", "duration": 2}
        ]
    }' \
    -o sequence-false.vrma
```

FusionVRMなどで `sequence-true.vrma` と `sequence-false.vrma` を再生し，歩行から停止への移り方や，手を振った後のお辞儀を比較してください．

- `continuous: true` は生成履歴を引き継ぎ，区間ごとに指示を切り替えます．直前の動きが残ることがあります．
- `false` は各区間を独立生成して接続します．姿勢制約や経由地と併用する場合はtrueまたは未指定にしてください．
- 省略時は従来の自動選択です．通常の複数区間では独立生成します．
- `segments` はARDY専用です．1～12件の各要素に `text` と秒数 `duration`（0.2秒以上）を指定します．合計は区切りの空白を含め4000文字，3600秒までです．生成時間はモデルのフレーム単位に丸められます．
- `segments` があれば動作分割用LLMを呼びません．`prompt` は省略可能で，併記すると表情などの補助情報に使います．全体の `duration` を指定すると各区間の時間を比例配分します．

## 3．姿勢制約付きモーションの生成

`initialPose` は開始姿勢，`targetPose` は終了姿勢を指定します（どちらも省略可能）．[サンプルJSON](examples/) を同梱しています．ARDY標準の条件付き生成と後処理を使用し，独自の端点補正は行いません．指定姿勢との厳密な一致は保証されません．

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
3. 返されたモーションの開始・終了姿勢の誤差（ボーン回転・腰の位置）を参考値として表示する（誤差だけで試験を失敗させない）．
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

systemdユーザサービス方式も利用できます．

[詳細な導入手順](docs/fork-setup.md)を参照してください．

## 6．ライセンス・補足

本家の[MITライセンス](LICENSE)を維持しています．モデルなどの個別の条件は[第三者ライセンス情報](THIRD_PARTY_NOTICES.md)を参照してください．モデル重みは同梱していません．本家由来の機能は[本家の資料](docs/upstream/INDEX.md)を参照してください．

従来の改造環境ではNF4版とA/B/Cの起き上がり動作を実機確認済みです．公開用一括インストーラによる新規GPU環境での動作は未検証です．

Docker版のGPU実機試験は未実施です．

## ARDYの高速化と逐次配信

`POST /v1/motions` のARDY専用設定です．省略時は従来の一括応答を維持します．

| 項目 | 既定値 | 動作 |
|---|---|---|
| `steps` | モデル既定の10 | 1〜10の整数．まず4と10を比較してください． |
| `seed` | 未指定 | 0〜4294967295の整数．比較時に固定します． |
| `low_latency` | false | 制約なし，または開始姿勢のみの場合に先読みを省略します．終了姿勢や経由地があれば先読みを保持します． |
| `stream` | false | trueでNDJSONを逐次配信します．`initialPose` と `targetPose` は単独でも同時でも使用できます．`continuous:false` と逐次配信，または姿勢指定と経由地の併用はHTTP 400です． |

### 計測と保存

トークンを設定したシェルで実行します．最初のchunkまでの時間とfinalまでの時間を分けて比較できます．初回のモデル準備にかかる時間は分けて扱ってください．出力先に同名ファイルがある場合は上書きします．

```bash
read -rs -p 'API token> ' TEXT_TO_MOTION_API_TOKEN
export TEXT_TO_MOTION_API_TOKEN
python3 tools/stream-check.py --steps 10 --output standard.vrma
python3 tools/stream-check.py --steps 4 --output fast.vrma
python3 tools/stream-check.py --steps 4 --low-latency --output fast-low.vrma
python3 tools/stream-check.py --poses initial --steps 4 --low-latency --output initial.vrma
python3 tools/stream-check.py --poses both --steps 10 --output both.vrma
```

### curlでの確認

```bash
curl -N --fail-with-body http://127.0.0.1:8787/v1/motions \
  -H "Authorization: Bearer $TEXT_TO_MOTION_API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"engine":"ardy","planner":"none","use_jev":false,"format":"vrma","prompt":"Wave the right hand","duration":6,"stream":true,"steps":4,"seed":42,"low_latency":true}' \
  -o wave.ndjson
```

`stream:false` にすると `format:vrma` は通常のバイナリを返します．保存拡張子は `.vrma` に変更してください．通常応答の `Server-Timing` に生成処理時間をミリ秒で記録します．

逐次応答はUTF-8の `application/x-ndjson` です．HTTPの受信単位に依存せず，改行単位で読みます．リバースプロキシの応答バッファリングは無効にしてください．

1. `meta` に `fps`，`numFrames`，`duration`（秒）が入ります．姿勢指定時は `poseConstraints` の `initial` と `target` で指定の受理を確認できます．姿勢の厳密な一致を示す値ではありません．
2. `chunk` の `index` と `startFrame` は0から始まります．各キーの `t` は先頭からの秒数です．`tracks[bone]` の `r` は局所XYZオイラー角（度），`hips` の `p` は基準位置（0，0.9，0）からの変位（m）です．Horizon 40では通常40フレームで，区間境界と末尾では短くなります．
3. `final` に `elapsed_ms` と，`format:vrma` なら `vrma_base64`，`format:json` なら `spec` が入ります．完成版には後処理や表情が反映されるため，途中の動作と差が生じます．
4. 配信開始後の失敗は `error` イベントで通知します．finalのない切断も失敗です．クライアント切断時には上流通信を中止し，ARDYは次の中断チェックで処理を停止します．実行中のGPU計算が即座に止まる保証はありません．

## Motion-API向けの内部接続

単独運用と内部運用のどちらかを選びます．通常の `compose.yaml` は従来どおりキー必須です．内部用の `compose.internal.yaml` は単独で指定してください．通常版と重ねるとポート公開の設定が残るため，併用しないでください．

内部用は `MOTION_INTERNAL=1` を明示し，ポートをホストに公開しません．キーを同時に渡すと起動を拒否します．Origin付きのブラウザー要求も拒否します．接続時のHostには以下のサービス名を使用してください．

| サービス | アドレス | API |
|---|---|---|
| 生成 | `http://text-to-vrma:8787` | `POST /v1/motions`（JSON入力，VRMAまたはNDJSON出力） |
| 認識 | `http://vrma-to-text:28002` | `POST /v1/motions/describe`（multipart入力，JSON出力），`POST /v1/motions/stream`（SSE出力） |
| 連続認識 | `ws://vrma-to-text:28002` | `/v1/motions/realtime`（独立したVRMAを時系列で送信） |

`GET /health` は両サービスで使用できます．生成のNDJSONの途中データはVRMAではありません．完成したバイナリを渡すには `format=vrma` と `stream=false` を指定します．

### 起動

同じDockerホスト上で，管理下のサービスだけを接続する専用ブリッジを一度作成します．

```bash
docker network create motion-backends
```

既定のネットワーク名は `MOTION_NETWORK` で両サービス共通に変更できます．Composeの `external: true` は作成済みネットワークを共有する指定です．初回モデル取得のため外向き通信は許可されます．同じネットワークのコンテナやDockerホストからはキーなしで利用できるため，信頼できないサービスを接続しないでください．別ホスト経由の利用には通常版と認証を使ってください．

このリポジトリ直下で実行します．NVIDIA GPUとNVIDIA Container Toolkitが必要です．

```bash
docker compose -f compose.internal.yaml up -d --build --wait --wait-timeout 1800
docker compose -f compose.internal.yaml exec text-to-vrma node tools/docker-health.mjs
```

停止は `docker compose -f compose.internal.yaml down` です．モデルを保持する場合は `-v` を付けないでください．両サービスの起動後は認識側の `check_backends.py` で結合テストを実行できます．
