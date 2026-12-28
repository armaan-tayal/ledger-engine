// Local unsupervised k-nearest-neighbour detector. The reference set and
// calibration split contain only simulated ordinary observations.
type Features = { amountPaise: number; newDevice: boolean; velocity: number };
function random(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
function sample(r: () => number, unusual: boolean): Features {
  return {
    amountPaise: Math.round(10 ** (unusual ? 4.8 + 2.6 * r() : 3 + 3.4 * r())),
    newDevice: r() < (unusual ? 0.64 : 0.08),
    velocity: Math.floor(r() ** 2 * (unusual ? 17 : 7)),
  };
}
function vector(f: Features) {
  return [
    Math.log10(1 + f.amountPaise) / 1.5,
    Number(f.newDevice),
    Math.min(25, f.velocity) / 5,
  ];
}
const rng = random(1729);
const reference = Array.from({ length: 512 }, () => vector(sample(rng, false)));
function distance(f: Features) {
  const [a, b, c] = vector(f);
  const ds = reference.map(
    ([x, y, z]) => (a - x) ** 2 + (b - y) ** 2 + (c - z) ** 2,
  );
  ds.sort((x, y) => x - y);
  return Math.sqrt(ds[7]);
}
const calibration = Array.from({ length: 256 }, () =>
  distance(sample(rng, false)),
).sort((a, b) => a - b);
export function score(f: Features, enabled = true) {
  const reasons: string[] = [];
  let points = 0;
  if (f.amountPaise >= 5000000) {
    points += 65;
    reasons.push("Amount at least ₹50,000");
  }
  if (f.newDevice) {
    points += 30;
    reasons.push("New device reported by simulator");
  }
  if (f.velocity >= 5) {
    points += 25;
    reasons.push("At least five prior sends in five minutes");
  }
  const d = enabled ? distance(f) : null;
  const anomalous = d !== null && d > calibration[250];
  if (anomalous) {
    points += 25;
    reasons.push("Outside the calibrated neighbourhood of usual transactions");
  }
  return {
    model: enabled ? "knn-8-v1" : "rules-only",
    features: f,
    distance: d,
    anomalous,
    reasons,
    score: Math.min(100, points),
    review: points >= 60,
  };
}
export function evaluate() {
  const r = random(92834);
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0;
  for (let i = 0; i < 2000; i++) {
    const anomaly = i % 10 === 0;
    const predicted = score(sample(r, anomaly)).anomalous;
    if (anomaly) predicted ? tp++ : fn++;
    else predicted ? fp++ : tn++;
  }
  return {
    tp,
    fp,
    fn,
    tn,
    precision: tp / (tp + fp),
    recall: tp / (tp + fn),
    falsePositiveRate: fp / (fp + tn),
  };
}
if (require.main === module) console.log(evaluate());
