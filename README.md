# Text-to-VRMA — 姿勢制約対応Fork

[English](README_EN.md) | [本家のドキュメント](docs/upstream/INDEX.md)

本リポジトリは，[Kirakun0328氏によるText-to-VRMA](https://github.com/Kirakun0328/text-to-vrma)（ベースバージョン 1.1.10）のForkです．

素晴らしいソフトウェアを開発し，オープンソースとして公開してくださったKirakun0328氏，NVIDIA ARDYの開発チーム，および関連技術の開発者の皆様に深く感謝いたします．

本Forkでは，NVIDIA [ARDY](https://github.com/nv-tlabs/ardy) を利用するモーション生成機能を拡張し，開始姿勢・終了姿勢を指定できるようにしています．

主な目的は，[FusionVRM](https://github.com/takago/FusionVRM) のようなアプリケーションから，現在のキャラクターの姿勢に応じたVRMAモーションをその場で生成することです．FusionVRM専用ではなく，HTTP APIを利用する他のアプリケーションからも使用できます．

## Forkで追加した機能

- `initialPose`：生成モーションの開始姿勢を指定．
- `targetPose`：生成モーションの終了姿勢を指定．
- ARDYの全身姿勢制約と，生成後の端点誤差補正．
- Linux向けのARDY・Text-to-VRMA APIサーバ一括起動スクリプト．
- NVIDIA CUDA向けNF4量子化テキストエンコーダの選択機能．
- 姿勢制約・起き上がり動作の試験スクリプト．

本家が提供するWeb UI，LLMキーフレーム生成，通常のARDY生成，VRMA出力などは本家由来の機能です．詳細は[本家のリポジトリ](https://github.com/Kirakun0328/text-to-vrma)を参照してください．本Forkで全機能を再検証したわけではありません．

## Linuxでの導入

Node.js 22，npm，Python環境を用意してください．NF4モードにはNVIDIA CUDA環境が必要です．既存のARDY環境も利用できます．新規構築には大容量のモデルダウンロードが必要です．

```bash
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
npm ci
bash tools/ardy-engine/install_linux.sh
```

NF4モードを使用する場合は，ARDYの仮想環境に `bitsandbytes` を導入します．

```bash
ARDY_ROOT="${ARDY_ROOT:-${XDG_DATA_HOME:-$HOME/.local/share}/text-to-vrma/ardy-engine}"
"$ARDY_ROOT/venv/bin/python" -m pip install bitsandbytes
```

```bash
cp -n .env.example .env
chmod 600 .env
bash start.sh
```

`start.sh` の既定はNF4モードです．標準エンコーダを選択する場合は `ARDY_TEXT_ENCODER=standard bash start.sh` とします．標準モードと新規環境での導入は公開準備時点で実機未検証です．

APIの既定アドレスは `http://127.0.0.1:8787/v1` です．外部から接続する場合は `.env` の `HOST` と `TEXT_TO_MOTION_API_TOKEN` を設定し，アクセス制限とTLSを使用してください．`.env` や実トークンは公開しないでください．内部ARDYポート2337は公開しないでください．

```bash
curl http://127.0.0.1:2337/health
```

`status: ok` と `poseConstraintsSupported: true` を確認してください．詳細は[導入・起動手順](docs/fork-setup.md)を参照してください．

## 姿勢制約API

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

## 動作試験

```bash
python3 tools/pose-conditioned-smoke.py
python3 tools/pose-getup-test.py
```

認証を有効にしている場合は `TEXT_TO_MOTION_API_TOKEN` を環境変数に設定してください．起き上がり試験では `getup-tests/A.vrma`（仰向け・終了姿勢なし），`B.vrma`（仰向け・立位），`C.vrma`（うつ伏せ・立位）を生成します．

元の改造版では3種類の自然な起き上がり動作と，FusionVRM v0.22.6での自動復帰（ブリッジからの復帰を含む）を実機で確認しています．公開用に整理した構成での再試験は未実施です．端点誤差がゼロでも，途中の動作の自然さや接地を保証するわけではありません．

## 制限事項

姿勢制約はARDYの通常の単発生成で使用します．ストリーミング生成と経由地の同時指定には未対応です．姿勢制約時にはループを無効化します．指・つま先・物理ボーン・ワールド座標の一致は保証しません．

## 謝辞・ライセンス

Text-to-VRMAの開発者Kirakun0328氏（Kiratchi氏），NVIDIA ARDYおよび関連ライブラリ・モデルの開発者の皆様に感謝します．本家の著作権表示と[MIT License](LICENSE)を維持しています．モデルやVRoidサンプルアバターには個別の条件が適用されます．[第三者ライセンス情報](THIRD_PARTY_NOTICES.md)を参照してください．ARDYおよびテキストエンコーダのモデル重みは同梱していません．

本家のREADMEは[アーカイブ](docs/upstream/INDEX.md)に保存しています．
