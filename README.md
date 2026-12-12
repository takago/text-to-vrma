# Text-to-VRMA — 姿勢制約対応Fork

[English](README_EN.md) | [本家のドキュメント](docs/upstream/INDEX.md)

本リポジトリは，[Kirakun0328氏によるText-to-VRMA](https://github.com/Kirakun0328/text-to-vrma)（ベースバージョン 1.1.10）のForkです．

素晴らしいソフトウェアを開発し，オープンソースとして公開してくださったKirakun0328氏，NVIDIA ARDYの開発チーム，および関連技術の開発者の皆様に深く感謝いたします．

本Forkでは，NVIDIA [ARDY](https://github.com/nv-tlabs/ardy) を利用するモーション生成機能を拡張し，開始姿勢・終了姿勢を指定できるようにしています．

主な目的は，[FusionVRM](https://github.com/takago/FusionVRM) のようなアプリケーションから，現在のキャラクターの姿勢に応じたVRMAモーションをその場で生成することです．FusionVRM専用ではなく，HTTP APIを利用する他のアプリケーションからも使用できます．

## 1．手っ取り早くサービス化して使う（推奨）

対象：Linux Mint / UbuntuなどのLinuxとNVIDIA GPU（NF4版）．NVIDIAドライバとGitは事前に導入してください．`nvidia-smi` でGPUを確認します．初回はモデルの取得に十分なディスク容量とネット接続が必要です．通常ユーザで実行します．

### 1-1．インストール

```bash
cd ~
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
bash install.sh
```

別のPCからFusionVRMなどで利用する場合は，最後の行を `bash install.sh --host 0.0.0.0` に置き換えてください．

依存ライブラリ，モデルの取得，APIトークンの生成，systemdユーザサービスの登録・有効化・起動を自動で行います．`install-service.sh` を別途実行する必要はありません．

### 1-2．動作確認

モデル読み込み完了後に実行します．

```bash
bash check.sh
bash check.sh --generate
```

2行目は英語の生成試験で `test.vrma` を保存します（既存ファイルは上書きしません）．

### 1-3．curlでVRMAを生成する

APIを直接利用する例です．`YOUR_API_TOKEN` を `.env` の `TEXT_TO_MOTION_API_TOKEN` に置き換えてください．別のPCから接続する場合やポートを変更した場合はURLも変更してください．実トークンを共有しないでください．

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

3秒の動作を `test.vrma` に保存します（既存ファイルを上書きします）．FusionVRMなどで再生してください．日本語入力には翻訳器が必要です．HTTPエラー時には出力をVRMAとして使用しないでください．

### 1-4．FusionVRMなどから接続

| 設定項目 | 値 |
|---|---|
| APIベースURL | `http://127.0.0.1:8787/v1` |
| APIトークン | `.env` の `TEXT_TO_MOTION_API_TOKEN` |

別のPCから接続する場合は，URLの `127.0.0.1` をサーバのIPアドレスに置き換えます．接続元を制限し，信頼できないネットワークではTLSを使用してください．ARDYの内部ポートや認証情報は公開しないでください．

### 1-5．ログイン前から起動する場合（任意）

```bash
sudo loginctl enable-linger "$USER"
```

これでログアウト後もユーザサービスを稼働させられます．

## 2．サービスの操作

| 操作 | コマンド |
|---|---|
| 状態確認 | `systemctl --user status text-to-vrma` |
| ログ確認 | `journalctl --user -u text-to-vrma -f` |
| 停止 | `systemctl --user stop text-to-vrma` |
| 起動 | `systemctl --user start text-to-vrma` |
| 再起動 | `systemctl --user restart text-to-vrma` |
| サービス解除 | `bash uninstall-service.sh` |

サービス解除ではソース，モデル，`.env`，systemd追加設定，linger設定を削除しません．

## 3．ホスト・ポートを指定して使う場合

インストール時に指定します．

```bash
bash install.sh --host 0.0.0.0 --port 8787 --ardy_port 2337
```

| オプション | 既定値 |
|---|---|
| `--host`（API待ち受け） | `127.0.0.1` |
| `--port`（APIポート） | `8787` |
| `--ardy_port`（内部ARDYポート） | `2337` |

ARDYはループバック固定です．既存の `.env` は明示指定した通信設定のみ変更し，トークンなどを保持します．既存サービスは先に停止してください．

## 4．サービス化せずに手動で使う場合

```bash
bash install.sh --no-service
bash start.sh
```

停止はCtrl+Cです．後からサービス化する場合は手動起動を停止して `bash install-service.sh` を実行します．既存サービスがある場合は先に停止してください．

## 5．更新する場合

```bash
cd ~/text-to-vrma
systemctl --user stop text-to-vrma
git pull --ff-only
bash install.sh
```

手動起動の場合も先に停止してください．既存設定とモデルキャッシュを再利用します．詳細設定，標準エンコーダ，pipの障害対策（`--clean-pip`）は[詳しい導入手順](docs/fork-setup.md)を参照してください．一括インストーラとsystemdのGPU実機試験は公開準備時点で未実施です．

## 6．Forkで追加した機能とAPI

- `initialPose`：生成モーションの開始姿勢を指定．
- `targetPose`：生成モーションの終了姿勢を指定．
- ARDYの全身姿勢制約と，生成後の端点誤差補正．
- Linux向けのARDY・Text-to-VRMA APIサーバ一括起動スクリプト．
- NVIDIA CUDA向けNF4量子化テキストエンコーダの選択機能．
- 姿勢制約・起き上がり動作の試験スクリプト．
- Linux向け一括インストーラとsystemdユーザサービス，動作確認スクリプト．

本家が提供するWeb UI，LLMキーフレーム生成，通常のARDY生成，VRMA出力などは本家由来の機能です．詳細は[本家のリポジトリ](https://github.com/Kirakun0328/text-to-vrma)を参照してください．本Forkで全機能を再検証したわけではありません．

### 姿勢制約API

`POST /v1/motions` に `initialPose` と `targetPose` を指定できます．いずれも省略可能で，`engine: ardy` の場合に対応します．

| フィールド | 内容 |
| --- | --- |
| `initialPose` | 開始姿勢 |
| `targetPose` | 終了姿勢 |
| `rotations` | VRMAのTポーズを基準とした20ボーンのローカル単位クォータニオン `[x,y,z,w]` |
| `hipsOffset` | 基準腰高0.9mからの相対変位（m） |

座標系はY-up，+Z前，+X左手側です．以下の例は取得済みの正規化姿勢をAPIへ送信する方法です（`vrm` と `targetPose` は呼び出し元が用意する変数です）．

```javascript
import { fromNormalizedPose } from './src/poseConstraints.js';
const h = vrm.humanoid;
const initialPose = fromNormalizedPose(
  h.getNormalizedPose(), h.normalizedRestPose.hips.position[1]
);
const response = await fetch('http://127.0.0.1:8787/v1/motions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    engine: 'ardy', planner: 'none', use_jev: false,
    format: 'vrma', duration: 6,
    prompt: 'Return to a relaxed standing posture.',
    initialPose, targetPose
  })
});
if (!response.ok) throw new Error(await response.text());
const vrma = await response.arrayBuffer();
```

Bearer認証を有効にした場合はAuthorizationヘッダも必要です．`planner: none` は外部LLMを使用しません．ボーン一覧，変換方式，対応範囲については[API仕様](docs/pose-conditioned-motion.md)を参照してください．

## 7．姿勢制約の試験

### 7-1．curlだけで姿勢制約付きモーションを生成する

[examples/](examples/) に試験スクリプトと同じ姿勢・プロンプト・長さを指定したJSONを同梱しています．リポジトリ直下で実行してください．

| JSON | 動作 | 長さ |
|---|---|---|
| `basic.request.json` | 腕を組む | 3秒 |
| `arm-transition.request.json` | 右腕を下ろす（開始・終了指定） | 4秒 |
| `A.request.json` | 仰向けから起き上がる（終了指定なし） | 6秒 |
| `B.request.json` | 仰向けから立位へ | 6秒 |
| `C.request.json` | うつ伏せから立位へ | 6秒 |

まず右腕の試験を行い，続けてA/B/Cを生成する例です．APIトークンは非表示で入力します．

```bash
read -rsp 'API token: ' TOKEN; echo
mkdir -p getup-tests
for name in arm-transition A B C; do
    curl --fail-with-body \
        http://127.0.0.1:8787/v1/motions \
        -H "Authorization: Bearer $TOKEN" \
        -H "Content-Type: application/json" \
        --data-binary "@examples/$name.request.json" \
        -o "getup-tests/$name.vrma" || break
done
unset TOKEN
```

生成結果は `getup-tests/` に保存されます（同名ファイルは上書きします）．JSONは `format: vrma` を指定しているため，直接VRMAが返ります．生成は確率的であり，過去の試験と同じ姿勢条件でも同一の動作になるとは限りません．

### 7-2．Pythonで端点誤差も検査する

```bash
read -rsp 'API token: ' TEXT_TO_MOTION_API_TOKEN; echo
export TEXT_TO_MOTION_API_TOKEN
python3 tools/pose-conditioned-smoke.py
python3 tools/pose-getup-test.py
unset TEXT_TO_MOTION_API_TOKEN
```

認証を有効にしている場合は `TEXT_TO_MOTION_API_TOKEN` を環境変数に設定してください．起き上がり試験では `getup-tests/A.vrma`（仰向け・終了姿勢なし），`B.vrma`（仰向け・立位），`C.vrma`（うつ伏せ・立位）を生成します．

元の改造版では3種類の自然な起き上がり動作と，FusionVRM v0.22.6での自動復帰（ブリッジからの復帰を含む）を実機で確認しています．公開用に整理した構成での再試験は未実施です．端点誤差がゼロでも，途中の動作の自然さや接地を保証するわけではありません．

## 8．制限事項

姿勢制約はARDYの通常の単発生成で使用します．ストリーミング生成と経由地の同時指定には未対応です．姿勢制約時にはループを無効化します．指・つま先・物理ボーン・ワールド座標の一致は保証しません．

## 9．ライセンス・本家の資料

Text-to-VRMAの開発者Kirakun0328氏（Kiratchi氏），NVIDIA ARDYおよび関連ライブラリ・モデルの開発者の皆様に感謝します．本家の著作権表示と[MIT License](LICENSE)を維持しています．モデルやVRoidサンプルアバターには個別の条件が適用されます．[第三者ライセンス情報](THIRD_PARTY_NOTICES.md)を参照してください．ARDYおよびテキストエンコーダのモデル重みは同梱していません．

本家のREADMEは[アーカイブ](docs/upstream/INDEX.md)に保存しています．
