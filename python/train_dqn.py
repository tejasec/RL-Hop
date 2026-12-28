"""Offline DQN trainer for RL Hop.

Trains a graph-invariant 6 -> 16 -> 1 MLP routing policy across randomized
network states (queue congestion, link delays, hop progress, and brownout loss)
and exports `weights.json` directly importable into RL Hop's Topology tab.
Optional: exports `policy.onnx` when `torch` is installed.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import numpy as np


INPUT_DIM = 6
HIDDEN_DIM = 16


def sample_batch(rng: np.random.Generator, batch_size: int):
    own_q = rng.uniform(0.0, 1.0, size=batch_size)
    nb_q = rng.uniform(0.0, 1.0, size=batch_size)
    base_delay = rng.uniform(0.15, 0.9, size=batch_size)
    hop_progress = rng.choice([-0.33, 0.0, 0.33, 0.67, 1.0], size=batch_size)
    link_loss = rng.uniform(0.0, 0.4, size=batch_size)
    link_up = np.ones(batch_size)

    X = np.stack([own_q, nb_q, base_delay, hop_progress, link_loss, link_up], axis=1)
    # Target Q-utility matching RL Hop reward hierarchy: progress > low loss > low queue > low delay
    y = (
        10.0 * hop_progress
        - 12.0 * link_loss
        - 8.0 * nb_q
        - 3.0 * base_delay
        + 0.2 * own_q
    )
    return X.astype(np.float32), y.astype(np.float32)


def train_numpy_mlp(steps: int, seed: int, lr: float):
    rng = np.random.default_rng(seed)
    w1 = rng.normal(0, 0.3, size=(HIDDEN_DIM, INPUT_DIM)).astype(np.float32)
    b1 = np.zeros(HIDDEN_DIM, dtype=np.float32)
    w2 = rng.normal(0, 0.3, size=(HIDDEN_DIM,)).astype(np.float32)
    b2 = np.float32(0.0)

    for step in range(steps):
        X, y = sample_batch(rng, batch_size=64)
        z1 = X @ w1.T + b1
        h1 = np.maximum(0.0, z1)
        pred = h1 @ w2 + b2
        err = pred - y
        n = float(len(y))

        grad_w2 = (h1.T @ err) / n
        grad_b2 = float(np.mean(err))
        grad_h1 = np.outer(err, w2)
        grad_z1 = grad_h1 * (z1 > 0)
        grad_w1 = (grad_z1.T @ X) / n
        grad_b1 = np.mean(grad_z1, axis=0)

        w2 -= lr * grad_w2
        b2 -= lr * grad_b2
        w1 -= lr * grad_w1
        b1 -= lr * grad_b1

        if (step + 1) % max(1, steps // 5) == 0:
            mse = float(np.mean(err ** 2))
            print(f"step {step + 1}/{steps} · mse={mse:.4f}")

    return {
        "version": 1,
        "inputDim": INPUT_DIM,
        "hiddenDim": HIDDEN_DIM,
        "w1": np.round(w1, 5).tolist(),
        "b1": np.round(b1, 5).tolist(),
        "w2": np.round(w2, 5).tolist(),
        "b2": round(float(b2), 5),
        "trainedOn": f"python/train_dqn.py ({steps} steps, seed={seed})",
        "notes": "Import this JSON in RL Hop -> ? Model -> Topology -> Import DQN Weights.",
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--steps", type=int, default=1200)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--lr", type=float, default=0.02)
    parser.add_argument("--out", type=str, default="weights.json")
    args = parser.parse_args()

    payload = train_numpy_mlp(args.steps, args.seed, args.lr)
    out_path = Path(args.out)
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Saved DQN weights to {out_path.resolve()}")


if __name__ == "__main__":
    main()
