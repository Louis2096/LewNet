import { ERR } from '../values';
import { checkFinite, collectNumbers, define, num, optNum } from './helpers';

define({
  name: 'PMT',
  category: 'finance',
  min: 3,
  max: 5,
  description: 'Regelmäßige Zahlung für ein Darlehen (Annuität).',
  args: 'Zins; Zzr; Bw; [Zw]; [F]',
  impl: ([r, n, p, f, t]) => {
    const rate = num(r!);
    const nper = num(n!);
    const pv = num(p!);
    const fv = optNum(f, 0);
    const type = optNum(t, 0) !== 0 ? 1 : 0;
    if (nper === 0) throw ERR.NUM;
    if (rate === 0) return -(pv + fv) / nper;
    const pow = Math.pow(1 + rate, nper);
    return checkFinite((-rate * (fv + pv * pow)) / ((1 + rate * type) * (pow - 1)));
  },
});

define({
  name: 'FV',
  category: 'finance',
  min: 3,
  max: 5,
  description: 'Zukünftiger Wert einer Investition.',
  args: 'Zins; Zzr; Rmz; [Bw]; [F]',
  impl: ([r, n, pm, p, t]) => {
    const rate = num(r!);
    const nper = num(n!);
    const pmt = num(pm!);
    const pv = optNum(p, 0);
    const type = optNum(t, 0) !== 0 ? 1 : 0;
    if (rate === 0) return -(pv + pmt * nper);
    const pow = Math.pow(1 + rate, nper);
    return checkFinite(-(pv * pow + (pmt * (1 + rate * type) * (pow - 1)) / rate));
  },
});

define({
  name: 'PV',
  category: 'finance',
  min: 3,
  max: 5,
  description: 'Barwert einer Investition.',
  args: 'Zins; Zzr; Rmz; [Zw]; [F]',
  impl: ([r, n, pm, f, t]) => {
    const rate = num(r!);
    const nper = num(n!);
    const pmt = num(pm!);
    const fv = optNum(f, 0);
    const type = optNum(t, 0) !== 0 ? 1 : 0;
    if (rate === 0) return -(fv + pmt * nper);
    const pow = Math.pow(1 + rate, nper);
    return checkFinite(-(fv + (pmt * (1 + rate * type) * (pow - 1)) / rate) / pow);
  },
});

define({
  name: 'NPER',
  category: 'finance',
  min: 3,
  max: 5,
  description: 'Anzahl der Zahlungsperioden.',
  args: 'Zins; Rmz; Bw; [Zw]; [F]',
  impl: ([r, pm, p, f, t]) => {
    const rate = num(r!);
    const pmt = num(pm!);
    const pv = num(p!);
    const fv = optNum(f, 0);
    const type = optNum(t, 0) !== 0 ? 1 : 0;
    if (rate === 0) {
      if (pmt === 0) throw ERR.NUM;
      return -(pv + fv) / pmt;
    }
    const a = pmt * (1 + rate * type) - fv * rate;
    const b = pmt * (1 + rate * type) + pv * rate;
    if (a / b <= 0) throw ERR.NUM;
    return checkFinite(Math.log(a / b) / Math.log(1 + rate));
  },
});

define({
  name: 'NPV',
  category: 'finance',
  min: 2,
  max: 255,
  description: 'Nettobarwert einer Investition.',
  args: 'Zins; Wert1; [Wert2]; …',
  impl: ([r, ...values]) => {
    const rate = num(r!);
    if (rate === -1) throw ERR.DIV0;
    return collectNumbers(values).reduce((s, v, i) => s + v / Math.pow(1 + rate, i + 1), 0);
  },
});

define({
  name: 'IRR',
  category: 'finance',
  min: 1,
  max: 2,
  description: 'Interner Zinsfuß.',
  args: 'Werte; [Schätzwert]',
  impl: ([v, g]) => {
    const flows = collectNumbers([v!]);
    if (!flows.some((x) => x > 0) || !flows.some((x) => x < 0)) throw ERR.NUM;
    let rate = optNum(g, 0.1);
    for (let iter = 0; iter < 100; iter++) {
      let npv = 0;
      let d = 0;
      for (let i = 0; i < flows.length; i++) {
        const f = Math.pow(1 + rate, i);
        npv += flows[i]! / f;
        d -= (i * flows[i]!) / (f * (1 + rate));
      }
      if (Math.abs(npv) < 1e-10) return rate;
      if (d === 0) break;
      const next = rate - npv / d;
      if (!Number.isFinite(next)) break;
      if (Math.abs(next - rate) < 1e-12) return next;
      rate = next;
    }
    throw ERR.NUM;
  },
});
