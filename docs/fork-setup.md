# Forkの導入と試験

本家 [Kirakun0328/text-to-vrma](https://github.com/Kirakun0328/text-to-vrma) v1.1.10 の拡張です．本家の機能・著作権表示を残しています．姿勢条件付きAPIは [仕様](pose-conditioned-motion.md) を参照してください．

## 1．一括インストール（推奨）

```bash
cd ~
git clone https://github.com/takago/text-to-vrma.git
cd text-to-vrma
bash install.sh --host 0.0.0.0 --port 8787 --key YOUR_API_TOKEN
```

対象はNVIDIA CUDA環境でNF4版を利用するLinuxサーバです．NVIDIAドライバとGitはあらかじめ必要です．Node.js 22以降（`--use-system-ca` 対応）を再利用し，不足時には公式Node.js 22のLinuxバイナリをHTTPSで取得してSHA-256を検査し，ユーザ領域に展開します（x86_64 / aarch64のみ．ARDYのaarch64環境は未検証）．システムのNode.jsは置き換えません．OSパッケージ不足時のみsudoで導入する場合があります．Python開発ヘッダは使用するPythonのバージョンに合わせます．

| オプション | 内容 |
|---|---|
| なし | ローカル接続用の新規設定を作成し，systemdユーザサービスを有効化・起動 |
| `--host ADDRESS` | API待ち受けアドレス（既定127.0.0.1） |
| `--port PORT` | APIポート（既定8787） |
| `--key TOKEN` | APIのBearerトークン（省略時は新規なら自動生成，既存なら保持） |
| `--no-service` | インストールだけ行い，サービスを登録・起動しない |
| `--clean-pip` | pipの個別設定・追加インデックスをこの実行に限り無効化する |

組み合わせも可能です．既存の `.env` は明示指定した通信設定と `--key` のみ変更します．`--key` を省略すれば既存トークンを保持します．新規設定のトークンはランダム生成し，権限600で保存します．`nano .env` で確認・変更できます．本物のトークンをGitHubやログに載せないでください．`--key` はシェル履歴やプロセス引数に残る可能性があります．

ARDYは内部で `127.0.0.1:2337` を使用します．ポートが競合する場合は停止後に `.env` の `ARDY_URL` を別のローカルポート（例：`http://127.0.0.1:2338`）へ変更してから起動してください．

ARDYの正常な仮想環境がある場合はPyTorchを再インストールせず再利用します．環境の確認に失敗した場合は本家由来のLinuxインストーラで修復・構築します（PyTorchの変更が発生することがあります）．NF4サーバ専用ルートでは通常の巨大な標準エンコーダのマージとElectron設定の書き込みを省略します．`bitsandbytes` と `accelerate` を確認・導入します．モデルを保存する既定の場所は `~/.local/share/text-to-vrma/ardy-engine` です（`XDG_DATA_HOME` 対応）．既存環境を別パスで利用する場合は `ARDY_ROOT=/absolute/path bash install.sh` と指定できます．サービス登録時にそのパスも保存します．手動起動時にも同じ `ARDY_ROOT` を指定してください．

### 1-1．動作確認

```bash
bash check.sh
bash check.sh --generate
```

最初のコマンドでARDYの `status: ok`，姿勢制約対応とAPIの認証付きヘルスチェックを確認します．2番目は英語プロンプトで3秒のVRMAを生成し，`test.vrma` に保存します．既存ファイルを上書きしません．日本語翻訳器の状態も表示しますが，この生成試験自体は日本語翻訳器の動作を検証しません．起動直後の読み込み中はサービスログを確認し，再度実行してください．

参考実測：2026年12月の従来のNF4実機環境（RTX 5090）では，モデル常駐時のARDY PythonプロセスのVRAM使用量は6136 MiBでした．環境・モデル・生成条件により異なるため，必要VRAMの保証値ではありません．

### 1-2．更新

```bash
systemctl --user stop text-to-vrma
git pull --ff-only
bash install.sh
```

手動起動の場合も停止してから更新してください．再実行時に既存の `.env` とモデルキャッシュを保持します．

### 1-3．pipでインストールに失敗する場合

Pythonのパッケージ取得先を独自設定している環境で，依存関係が解決できない場合に限り `bash install.sh --clean-pip` を試してください．このオプションは `PIP_EXTRA_INDEX_URL` を解除し，`PIP_CONFIG_FILE=/dev/null`，`PIP_INDEX_URL=https://pypi.org/simple` を当該インストーラのプロセスだけに設定します．PyTorchのCUDA用インデックスは下位インストーラが明示します．証明書検証を無効にするものではありません．

## 2．手動導入・標準エンコーダ（従来方式）

標準エンコーダやGUI用の本家由来のインストール経路も残しています．Node.js 22以降，npm，Python環境を用意して以下を実行します．標準エンコーダの構築では大容量のダウンロードが発生します．

```bash
npm ci
bash tools/ardy-engine/install_linux.sh
cp -n .env.example .env
chmod 600 .env
ARDY_TEXT_ENCODER=standard bash start.sh
```

手動でNF4に切り替える場合はARDYの仮想環境に `bitsandbytes accelerate` を導入してください．`start.sh` の既定はNF4です．`TEXT_ENCODER_DEVICE` で標準エンコーダのデバイスを変更できます（既定CPU）．標準エンコーダ経路は実機未検証です．

## 3．systemdによる自動起動（Linux）

一括インストーラの既定でサービスを登録します．手動導入または `--no-service` の場合は，サーバを停止してから通常ユーザで実行してください（sudo不要）．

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

## 4．姿勢制約の試験

[curlによる基本生成と姿勢制約付き生成](../README.md#3姿勢制約付きモーションの生成)および[リクエストJSON集](../examples/)も利用できます．Python試験では端点誤差を参考値として表示します．独自の端点補正は行わず，誤差だけで試験を失敗させません．

APIキーをコマンド履歴に残さないように入力する例（Bearer認証が有効な場合のみ）．

```bash
read -rsp 'API token: ' TEXT_TO_MOTION_API_TOKEN; echo
export TEXT_TO_MOTION_API_TOKEN
python3 tools/pose-conditioned-smoke.py
python3 tools/pose-getup-test.py
unset TEXT_TO_MOTION_API_TOKEN
```

A（仰向け・目標なし），B（仰向け・立位目標），C（うつ伏せ・立位目標）のVRMAが生成されます．端点誤差だけでなく再生時の動作も確認してください．生成されたJSON・VRMAはGit管理対象外です．FusionVRM v0.22.6で利用できます．

## 5．ライセンス

本家のMIT LICENSEおよび THIRD_PARTY_NOTICES.md を保持しています．NF4モデルは別途取得し，モデル重みは同梱しません．[NF4モデル配布元](https://huggingface.co/voxta/Llama-3-8B-LLM2Vec-ARDY-NF4) の条件も確認してください．
