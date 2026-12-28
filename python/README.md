# Offline DQN Trainer (No Live Backend Needed)

Train a graph-invariant `6 → 16 → 1` routing policy offline and import the exported `weights.json` directly into **RL Hop** (`? Model → Topology → Import DQN Weights`).

```bash
pip install -r requirements.txt
python train_dqn.py --steps 1200 --seed 42 --out weights.json
```

### Feature Schema (6 inputs)
1. `normOwnQ` — current router buffer occupancy (`0..1`)
2. `normNbQ` — candidate neighbor buffer occupancy (`0..1`)
3. `normBaseDelay` — link propagation delay scaled by `50 ms`
4. `normHopProgress` — `(hopsToTarget[u] - hopsToTarget[v]) / 3`
5. `normLinkLoss` — effective link + brownout loss probability (`0..1`)
6. `isLinkUp` — binary up indicator (`1` for active candidates)
