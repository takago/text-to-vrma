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
- Linux向け一括インストーラとsystemdユーザサービス，動作確認スクリプト．

本家が提供するWeb UI，LLMキーフレーム生成，通常のARDY生成，VRMA出力などは本家由来の機能です．詳細は[本家のリポジトリ](https://github.com/Kirakun0328/text-to-vrma)を参照してください．本Forkで全機能を再検証したわけではありません．

## Linuxでの簡単インストール（NVIDIA GPU / NF4）

Linux Mint / UbuntuなどのLinuxで，NVIDIAドライバが動作していること（`nvidia-smi`）を確認してください．通常ユーザで実行します．`git` がなければ，Mint / Ubuntuでは `sudo apt install git` で導入してください．初回は大容量のモデルを取得します．十分なディスク空き容量とネット接続が必要です．

```bash
cd ~
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
bash install.sh
```

これだけでNode.js・npmの準備（必要時のみ公式Node.js 22をユーザ領域に取得），npm依存関係，ARDY，NF4用ライブラリ，モデルの取得，API設定の作成，systemdユーザサービスの登録・自動起動設定・起動要求まで行います．既存の正常なARDY仮想環境とモデルキャッシュを再利用します．ドライバの導入は行いません．

別のPC上のFusionVRMから利用する**新規インストール**では，代わりに次を実行します．

```bash
bash install.sh --host 0.0.0.0 --port 8787 --ardy_port 2337
```

新規の `.env` に安全な乱数からAPIトークンを生成します．既存の `.env` は明示指定した通信設定のみ変更し，トークン等は保持します．既定のAPI URLは `http://127.0.0.1:8787/v1` です．LAN利用時はサーバのIPアドレスに置き換え，`.env` の `TEXT_TO_MOTION_API_TOKEN` をクライアントに設定してください．認証情報は公開せず，接続元を制限し，信頼できないネットワークではTLSを使用してください．内部ARDYポート2337を外部に公開しないでください．

モデルの読み込み完了後に動作確認します．

```bash
bash check.sh
bash check.sh --generate  # 英語の生成試験，test.vrmaを保存（既存ファイルは上書きしない）
```

別途手動起動したい場合は `bash install.sh --no-service` の後に `bash start.sh` を実行します．起動中のサービスを更新する場合は先に `systemctl --user stop text-to-vrma` を実行してください．既存の設定を保持したまま `bash install.sh` を再実行できます．

標準エンコーダの手動導入，pip設定に起因する障害対策，VRAMの参考実測値は[導入・起動手順](docs/fork-setup.md)を参照してください．一括インストーラによる新規環境の構築は実機未検証です．

## systemdによる自動起動（Linux）

通常の `bash install.sh` では自動でサービスを登録します．`--no-service` を指定した場合や手動構築した場合は，手動起動を停止してから通常ユーザで以下を実行してください（sudo不要）．

```bash
bash install-service.sh
```

実際のリポジトリの配置場所と，現在のシェルで使用しているNode.js・npmのPATHをサービス定義に設定します．サービスを登録・有効化して起動します．再実行すると定義を更新して再起動します．サービス名は `text-to-vrma.service` です．

```bash
systemctl --user status text-to-vrma
journalctl --user -u text-to-vrma -f
systemctl --user restart text-to-vrma
systemctl --user stop text-to-vrma
systemctl --user start text-to-vrma
```

ログイン前から起動し，ログアウト後も稼働させる場合は，必要に応じて以下を実行します．

```bash
sudo loginctl enable-linger "$USER"
```

APIの認証設定は従来どおりリポジトリ直下の `.env` を使用します．サービス定義にAPIキーは書き込みません．ARDYの起動環境（例：`ARDY_ROOT`，`ARDY_TEXT_ENCODER`）を変更する場合は `systemctl --user edit text-to-vrma` で次のような設定を追加し，再起動してください（通常のシェルの環境変数は自動継承されません）．

```ini
[Service]
Environment=ARDY_TEXT_ENCODER=standard
```

アンインストールは以下で行います．ソース，モデル，`.env`，追加のsystemd設定およびlinger設定は削除しません．

```bash
bash uninstall-service.sh
```

配置場所やNode.jsのバージョンを変更した場合は，インストールスクリプトを再実行してください．systemdの実機起動は公開準備時点では未検証です．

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
