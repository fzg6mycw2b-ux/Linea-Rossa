// Car roster. Fictional marques in the GTA tradition, each modelled on a real car's
// proportions, drivetrain and published performance figures.
// Units: kg, m, kW, Nm, rpm.

export const CARS = [
  {
    id: 'giuliana', make: 'Albarossa', model: 'Giuliana QV', tag: 'Twin-turbo super-saloon',
    blurb: '2.9 twin-turbo V6, 510 hp, rear-wheel drive and a carbon prop-shaft. Light, sharp and loud. The one to beat.',
    based: 'Italian QV super-saloon',
    glb: 'assets/cars/giuliana.glb.txt',
    credit: { title: '2016 Alfa Romeo Giulia Quadrifoglio', author: 'Ddiaz Design', url: 'https://sketchfab.com/3d-models/2016-alfa-romeo-giulia-quadrifoglio-8985b52ac8a84aaf90ccaa5669697001', license: 'CC BY-NC-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' },
    mass: 1620, wheelbase: 2.82, cgFront: 0.50, cgH: 0.47, trackW: 1.60, wheelR: 0.345,
    drive: 'RWD', frontTorque: 0, mu: 1.14, inertiaK: 1.05,
    torque: [[900, 330], [1800, 520], [2500, 600], [5000, 600], [6500, 551], [7300, 470]],
    idle: 850, redline: 7000, limiter: 7250,
    gears: [5.0, 3.2, 2.14, 1.72, 1.31, 1.0, 0.82, 0.64], final: 3.09, shiftTime: 0.12,
    cdA: 0.74, downforce: 0.10, brake: 15500, maxSteer: 0.58,
    turbo: true, sound: { type: 'v6tt', cyl: 6, res: 210, rough: 0.35, bright: 0.65 },
    body: {
      style: 'saloon', length: 4.64, width: 1.87, height: 1.43, wheelArch: 0.40,
      // side profile (x forward from rear, y up) as fractions of length & height
      lower: [[0.00, 0.30], [0.01, 0.55], [0.04, 0.70], [0.14, 0.73], [0.24, 0.72], [0.70, 0.66], [0.86, 0.62], [0.95, 0.56], [0.995, 0.43], [1.0, 0.30], [0.98, 0.14]],
      cabin: [[0.17, 0.71], [0.26, 0.98], [0.36, 1.0], [0.56, 0.98], [0.70, 0.68]],
      grille: 'shield', lights: 'slim', tail: 'split', exhaust: 4, spoiler: 'lip', vents: true,
    },
    colors: [['Rosso Competizione', 0x9d0b12], ['Verde Montreal', 0x0e3b2a], ['Trofeo White', 0xe9e8e2], ['Misano Blue', 0x123a8a], ['Vulcano Black', 0x101012], ['Ocra GT Junior', 0xc58a1a]],
    wheelColor: 0x2a2b2e, caliper: 0xd6b000,
  },
  {
    id: 'k3', make: 'Kessler', model: 'K3 Competition', tag: 'Twin-turbo sports saloon',
    blurb: 'Straight-six twin-turbo with 650 Nm. Heavier than the Italian, but brutal out of slow corners.',
    based: 'German M-division saloon',
    mass: 1800, wheelbase: 2.86, cgFront: 0.52, cgH: 0.50, trackW: 1.62, wheelR: 0.35,
    drive: 'RWD', frontTorque: 0, mu: 1.12, inertiaK: 1.1,
    torque: [[900, 360], [1800, 560], [2750, 650], [5500, 650], [6250, 573], [7400, 470]],
    idle: 800, redline: 7200, limiter: 7400,
    gears: [5.0, 3.2, 2.14, 1.72, 1.31, 1.0, 0.82, 0.64], final: 3.15, shiftTime: 0.14,
    cdA: 0.76, downforce: 0.08, brake: 16500, maxSteer: 0.56,
    turbo: true, sound: { type: 'i6tt', cyl: 6, res: 180, rough: 0.15, bright: 0.55 },
    body: {
      style: 'saloon', length: 4.79, width: 1.90, height: 1.43, wheelArch: 0.41,
      lower: [[0.00, 0.30], [0.01, 0.56], [0.04, 0.71], [0.15, 0.74], [0.25, 0.73], [0.70, 0.68], [0.87, 0.65], [0.96, 0.58], [0.995, 0.45], [1.0, 0.30], [0.98, 0.13]],
      cabin: [[0.18, 0.73], [0.28, 0.98], [0.38, 1.0], [0.57, 0.98], [0.71, 0.70]],
      grille: 'kidney', lights: 'angular', tail: 'split', exhaust: 4, spoiler: 'lip', vents: true,
    },
    colors: [['Isle of Man Green', 0x0f4a3a], ['Sao Paulo Yellow', 0xd8b21a], ['Brooklyn Grey', 0x8c9194], ['Portimao Blue', 0x1d4fa8], ['Alpine White', 0xeeeeea]],
    wheelColor: 0x1b1c1e, caliper: 0xc81818,
  },
  {
    id: 'raiden', make: 'Takumi', model: 'Raiden GT', tag: 'All-wheel-drive grand tourer',
    blurb: 'Hand-built 3.8 twin-turbo V6 and clever AWD. Launches like a missile and forgives almost anything.',
    based: 'Japanese AWD supercar',
    mass: 1760, wheelbase: 2.78, cgFront: 0.54, cgH: 0.47, trackW: 1.60, wheelR: 0.35,
    drive: 'AWD', frontTorque: 0.33, mu: 1.12, inertiaK: 1.1,
    torque: [[900, 380], [2000, 560], [3300, 633], [5800, 633], [6800, 590], [7300, 500]],
    idle: 900, redline: 7000, limiter: 7200,
    gears: [4.06, 2.30, 1.59, 1.25, 1.0, 0.80], final: 3.70, shiftTime: 0.10,
    cdA: 0.72, downforce: 0.14, brake: 17000, maxSteer: 0.55,
    turbo: true, sound: { type: 'v6tt', cyl: 6, res: 160, rough: 0.25, bright: 0.45 },
    body: {
      style: 'coupe', length: 4.71, width: 1.90, height: 1.37, wheelArch: 0.41,
      lower: [[0.00, 0.30], [0.005, 0.60], [0.03, 0.74], [0.12, 0.76], [0.66, 0.66], [0.84, 0.60], [0.95, 0.53], [0.995, 0.42], [1.0, 0.30], [0.98, 0.14]],
      cabin: [[0.12, 0.75], [0.30, 1.0], [0.50, 0.99], [0.69, 0.67]],
      grille: 'wide', lights: 'angular', tail: 'quadround', exhaust: 4, spoiler: 'ducktail', vents: true,
    },
    colors: [['Ultimate Silver', 0xb8bcc0], ['Bayside Blue', 0x1846b0], ['Katsura Orange', 0xd8621a], ['Gun Metallic', 0x3c3f44], ['Pearl White', 0xece9e1]],
    wheelColor: 0x2c2c2c, caliper: 0x1a1a1a,
  },
  {
    id: 'stampede', make: 'Colt', model: 'Stampede GT', tag: 'Five-litre muscle coupe',
    blurb: 'Naturally aspirated 5.0 V8, a six-speed and a long nose. Big torque, lazy rear end, perfect for smoky slides.',
    based: 'American pony car',
    mass: 1780, wheelbase: 2.72, cgFront: 0.54, cgH: 0.52, trackW: 1.62, wheelR: 0.345,
    drive: 'RWD', frontTorque: 0, mu: 1.06, inertiaK: 1.15,
    torque: [[800, 380], [2000, 470], [3500, 520], [4900, 563], [7150, 478], [7700, 420]],
    idle: 750, redline: 7400, limiter: 7600,
    gears: [3.66, 2.43, 1.69, 1.32, 1.0, 0.65], final: 3.73, shiftTime: 0.2,
    cdA: 0.84, downforce: 0.04, brake: 15500, maxSteer: 0.6,
    turbo: false, sound: { type: 'v8', cyl: 8, res: 120, rough: 0.6, bright: 0.5 },
    body: {
      style: 'fastback', length: 4.81, width: 1.92, height: 1.40, wheelArch: 0.41,
      lower: [[0.00, 0.30], [0.005, 0.60], [0.03, 0.74], [0.14, 0.76], [0.62, 0.72], [0.84, 0.70], [0.97, 0.66], [1.0, 0.50], [1.0, 0.30], [0.98, 0.14]],
      cabin: [[0.10, 0.75], [0.36, 1.0], [0.52, 0.99], [0.64, 0.71]],
      grille: 'wide', lights: 'angular', tail: 'tri', exhaust: 4, spoiler: 'ducktail', vents: false,
    },
    colors: [['Race Red', 0xb3121b], ['Grabber Blue', 0x2a7fd0], ['Shadow Black', 0x0e0e10], ['Eruption Green', 0x2f5d32], ['Oxford White', 0xebebe6]],
    wheelColor: 0x141414, caliper: 0xc01010,
  },
  {
    id: 'pfalz', make: 'Pfalz', model: '912 RS', tag: 'Rear-engined track weapon',
    blurb: 'Flat-six that screams to 9,000 rpm, wing, semi-slicks and the engine behind the rear axle. Fastest in the corners.',
    based: 'German rear-engined GT3 car',
    mass: 1500, wheelbase: 2.46, cgFront: 0.39, cgH: 0.45, trackW: 1.58, wheelR: 0.345,
    drive: 'RWD', frontTorque: 0, mu: 1.24, inertiaK: 0.95,
    torque: [[1000, 300], [3000, 400], [5000, 440], [6100, 470], [8400, 427], [9300, 350]],
    idle: 1000, redline: 9000, limiter: 9200,
    gears: [3.75, 2.38, 1.72, 1.34, 1.11, 0.96, 0.84], final: 4.97, shiftTime: 0.08,
    cdA: 0.78, downforce: 0.34, brake: 17500, maxSteer: 0.55,
    turbo: false, sound: { type: 'flat6', cyl: 6, res: 300, rough: 0.2, bright: 0.9 },
    body: {
      style: 'rear', length: 4.57, width: 1.85, height: 1.28, wheelArch: 0.39,
      lower: [[0.00, 0.32], [0.005, 0.62], [0.05, 0.75], [0.18, 0.78], [0.38, 0.80], [0.62, 0.66], [0.80, 0.60], [0.93, 0.56], [0.99, 0.45], [1.0, 0.32], [0.97, 0.15]],
      cabin: [[0.14, 0.78], [0.30, 0.99], [0.48, 1.0], [0.60, 0.92], [0.67, 0.66]],
      grille: 'none', lights: 'round', tail: 'bar', exhaust: 2, spoiler: 'wing', vents: true,
    },
    colors: [['Guards Red', 0xb8121a], ['Python Green', 0x5fa83c], ['GT Silver', 0xa9adb1], ['Shark Blue', 0x1f68c8], ['Black', 0x0d0d0f]],
    wheelColor: 0x8d8f93, caliper: 0xd03010,
  },
  {
    id: 'toro', make: 'Toro', model: 'Sfuriato V10', tag: 'Mid-engined supercar',
    blurb: '5.2 V10 behind your head, 640 hp, all-wheel drive with a rear bias. Outrageous speed and an even louder voice.',
    based: 'Italian V10 supercar',
    mass: 1520, wheelbase: 2.62, cgFront: 0.43, cgH: 0.42, trackW: 1.67, wheelR: 0.35,
    drive: 'AWD', frontTorque: 0.25, mu: 1.18, inertiaK: 1.0,
    torque: [[1000, 330], [3000, 480], [5000, 560], [6500, 600], [8000, 561], [8800, 480]],
    idle: 1000, redline: 8500, limiter: 8700,
    gears: [3.13, 2.59, 1.90, 1.48, 1.19, 0.97, 0.80], final: 4.4, shiftTime: 0.1,
    cdA: 0.76, downforce: 0.24, brake: 18500, maxSteer: 0.55,
    turbo: false, sound: { type: 'v10', cyl: 10, res: 260, rough: 0.3, bright: 0.85 },
    body: {
      style: 'wedge', length: 4.52, width: 1.93, height: 1.17, wheelArch: 0.40,
      lower: [[0.00, 0.32], [0.0, 0.66], [0.10, 0.74], [0.40, 0.80], [0.60, 0.70], [0.82, 0.56], [0.96, 0.46], [1.0, 0.36], [0.99, 0.18]],
      cabin: [[0.30, 0.79], [0.42, 1.0], [0.55, 0.97], [0.72, 0.62]],
      grille: 'none', lights: 'y', tail: 'y', exhaust: 2, spoiler: 'lip', vents: true,
    },
    colors: [['Verde Mantis', 0x7ab51a], ['Arancio Borealis', 0xe0661a], ['Giallo Inti', 0xe2b80f], ['Bianco Monocerus', 0xefefea], ['Nero Noctis', 0x0b0b0c], ['Viola Pasifae', 0x4a1a70]],
    wheelColor: 0x1d1d1f, caliper: 0xd8b000,
  },
  {
    id: 'sprint', make: 'Hikari', model: 'Sprint 86', tag: 'Lightweight eighties hatch',
    blurb: '130 hp twin-cam, 970 kg and a limited-slip diff. Slow on paper, endlessly fun sideways. Pure drift school.',
    based: 'Japanese 80s drift hero',
    mass: 970, wheelbase: 2.40, cgFront: 0.53, cgH: 0.50, trackW: 1.36, wheelR: 0.29,
    drive: 'RWD', frontTorque: 0, mu: 1.02, inertiaK: 1.0,
    torque: [[800, 95], [2500, 125], [4000, 140], [5800, 149], [6600, 140], [7800, 118]],
    idle: 900, redline: 7600, limiter: 7800,
    gears: [3.587, 2.022, 1.384, 1.0, 0.861], final: 4.3, shiftTime: 0.22,
    cdA: 0.66, downforce: 0.0, brake: 9500, maxSteer: 0.62,
    turbo: false, sound: { type: 'i4', cyl: 4, res: 260, rough: 0.2, bright: 0.8 },
    body: {
      style: 'hatch', length: 4.2, width: 1.63, height: 1.34, wheelArch: 0.33,
      lower: [[0.00, 0.28], [0.0, 0.60], [0.03, 0.70], [0.25, 0.71], [0.70, 0.68], [0.88, 0.66], [0.98, 0.60], [1.0, 0.46], [1.0, 0.28], [0.98, 0.14]],
      cabin: [[0.03, 0.70], [0.12, 0.97], [0.48, 1.0], [0.68, 0.68]],
      grille: 'slot', lights: 'popup', tail: 'bar', exhaust: 1, spoiler: 'none', vents: false,
    },
    colors: [['High-Tech Two-Tone', 0xe9e8e4], ['Panda Black', 0x111112], ['Rally Red', 0xb51e1e], ['Sky Blue', 0x6fa4d8]],
    wheelColor: 0xb9b9b9, caliper: 0x444444,
  },
];

export function carById(id) { return CARS.find(c => c.id === id) || CARS[0]; }

export function torqueAt(spec, rpm) {
  const t = spec.torque;
  if (rpm <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (rpm <= t[i][0]) {
      const f = (rpm - t[i - 1][0]) / (t[i][0] - t[i - 1][0]);
      return t[i - 1][1] + (t[i][1] - t[i - 1][1]) * f;
    }
  }
  return t[t.length - 1][1];
}

export function peakPower(spec) {
  let p = 0;
  for (let r = spec.idle; r <= spec.redline; r += 50) p = Math.max(p, torqueAt(spec, r) * r * Math.PI / 30);
  return p / 1000; // kW
}
