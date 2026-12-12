# 姿勢条件付きモーション生成（実験版）

Text-to-VRMA 1.1.10 をベースにしたForkの拡張APIです．起動方法は [Forkの導入手順](fork-setup.md) を参照してください．

## 更新と試験

既存の text-to-vrma と ARDY を停止し，変更ファイルを既存リポジトリに上書きしてください．既存の .env，node_modules，モデル，仮想環境はそのまま使えます．既存の起動手順（Linuxでは `bash start.sh`）で再起動します．Python ARDY 側 `http://127.0.0.1:2337/health` の `status: ok` と `poseConstraintsSupported: true` を確認します．

```bash
python3 tools/pose-conditioned-smoke.py
```

APIサーバの既定ポートは8787です．異なる場合は `--url http://localhost:PORT/v1` を指定します．サンプルは右腕を上げた姿勢から両腕を下ろして立つ動作を生成し，JSON・VRMAを保存します．`--initial-pose` / `--target-pose` に後述のJSONファイルを指定できます．出力は `pose-transition.json` と `pose-transition.vrma` です．

## API仕様

`POST /v1/motions` に `initialPose` と `targetPose` を追加（いずれも省略可能）．`engine: ardy` のみ対応．姿勢指定時にはループを無効にします．`planner: none` なら外部LLMを使いません．`format: json` または `vrma` が使えます．

- `initialPose`: 先頭フレームを条件にする．
- `targetPose`: 最終フレームを条件にする．
- `rotations`: 下記20ボーンすべてのローカル単位クォータニオン `[x,y,z,w]`（VRMAのTポーズ基準）．欠けている任意ボーンは `[0,0,0,1]`．
- `hipsOffset`: VRMAの基準腰高0.9mからの相対変位 `[x,y,z]`（m）．キャラクターの画面内移動やシーンの絶対位置とは分離する．座標軸は Y-up，+Z前，+X左手側．

```javascript
import { fromNormalizedPose } from './src/poseConstraints.js';

// VRM humanoid がアニメーションの最終姿勢を保持している時点で採取する．
const h = vrm.humanoid;
const initialPose = fromNormalizedPose(h.getNormalizedPose(), h.normalizedRestPose.hips.position[1]);
const response = await fetch('http://127.0.0.1:8787/v1/motions', {
  method: 'POST', headers: {'Content-Type':'application/json'},
  body: JSON.stringify({engine:'ardy', planner:'none', use_jev:false,
    format:'vrma', duration:4,
    prompt:'Slowly return to a relaxed standing posture with arms at the sides.', initialPose}),
});
if (!response.ok) throw new Error(await response.text());
const vrma = await response.arrayBuffer();
```

`targetPose` も同じ形式で指定できます．立ち姿をモデルに任せる場合は省略してください．20ボーンは `src/poseConstraints.js` の `POSE_BONES` で定義されています．既存の `/generate` にも同じフィールドを追加しました（`text` を指定）．`/generate-stream` と経由地の同時指定には未対応です．従来の姿勢指定なしの生成は従来どおりです．

## 実装と制限

- 既存の `retarget.py` の逆変換で Core27 のローカル回転とルート位置を求めます．未出力の中間関節・指・つま先の回転は恒等とします．
- 固定コミット `693f74d13b3d04a0a22ce127ee79c929dd89756b` の `ardy.constraints.FullBodyConstraintSet` を利用し，モデルへ直接制約を渡します．複数セグメントの独立生成・縫い合わせは姿勢条件付き生成の場合のみ使用しません．
- ARDYの全身制約は主として位置を拘束するため，生成・接地後処理後に端点の回転/位置残差を最大約0.35秒でフェード補正します．端点の正確さを優先するため接地補正と競合する可能性があります．通常の腕拡幅6度は姿勢指定時のみ無効化します．
- JSONの `spec.poseConstraints` に `initial`, `target`, `method` が返ります．旧ARDYサーバが新しい入力を無視した場合はNode APIがエラーを返します．VRMAは従来どおりバイナリです．
- VRMの体型，指，つま先，物理ボーン，ワールド座標，動作の速度/慣性までは一致を保証しません．転倒・着席からの自然な動き，足滑り，アバターごとの見た目は実機評価が必要です．
- FusionVRM v0.22.6 は現在姿勢を利用した自動復帰に対応しています．

参考：
- [ARDY constraints.py（固定コミット）](https://github.com/nv-tlabs/ardy/blob/693f74d13b3d04a0a22ce127ee79c929dd89756b/ardy/constraints.py)
- [Three-VRM 3.4.4 VRMRig.ts](https://github.com/pixiv/three-vrm/blob/v3.4.4/packages/three-vrm-core/src/humanoid/VRMRig.ts)
