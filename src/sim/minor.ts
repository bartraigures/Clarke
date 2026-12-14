// Dwarf planets and asteroids. Orbits are osculating elements from NASA JPL's
// Small-Body Database at the epoch given (seconds since J2000), held fixed.
// Masses are published values where they exist; Gaspra, Apophis and Sedna are
// estimated from their size at 2 g/cm3.
// Rock types (`rock`, for mining) are the spectral classes, folded into four:
// Apophis Sq, Eros, Gaspra, Ida, Juno S; Bennu B, Pallas B, Ceres C/G, Hygiea C,
// Interamnia F, Davida C: carbon-rich; Psyche M (metal); Vesta V (basalt). The
// dwarf planets beyond Neptune are ice and dark organics: C.
// Ceres, Vesta and Pluto turn by their IAU models (iau.ts); the others by a
// steady day about the ecliptic pole (their poles are not in the data).
// Accuracy: two-body propagation from the osculating set drifts by roughly
// an arcminute a year for a main-belt asteroid (Jupiter's pull); the epochs
// are 2026-06 for most, 2016 for Pluto, 2011 for Bennu (CHECK: refresh from
// the SBDB for a later date).
import type { BodyDef } from './sol';
import { IAU, iauFields } from './iau';
import { ephElements, satEph } from './ephemeris';
import { PLUTO_FIT } from './moonfits';

const AU = 1.495978707e11;
const D = Math.PI / 180;

export const MINOR: BodyDef[] = [
  { id: 'apophis', rock: 'S', name: 'Apophis', kind: 'asteroid', parent: 'sun', mu: 2.74708, radius: 170, color: 0x8a8078, dayHours: 30.56,
    elements: { a: 0.9223592206975018 * AU, e: 0.1911492279663492, i: 3.340996879880978 * D, lan: 203.8936514240762 * D, argp: 126.6795706895841 * D, M0: 175.3304026592739 * D, epoch: 834235200.0 } },
  { id: 'bennu', rock: 'C', name: 'Bennu', kind: 'asteroid', parent: 'sun', mu: 4.8904, radius: 242.2, color: 0x4a4744, dayHours: 4.296061,
    elements: { a: 1.126391025894812 * AU, e: 0.2037450762416414, i: 6.03494377024794 * D, lan: 2.06086619569642 * D, argp: 66.22306084084298 * D, M0: 101.703952002457 * D, epoch: 347112000.0 } },
  { id: 'eros', rock: 'S', name: 'Eros', kind: 'asteroid', parent: 'sun', mu: 446300, radius: 8420, color: 0xa58f78, dayHours: 5.27,
    elements: { a: 1.458243716760167 * AU, e: 0.2228779627700761, i: 10.82854410314273 * D, lan: 304.2679713350896 * D, argp: 178.9181319135911 * D, M0: 62.51145501986792 * D, epoch: 834235200.0 } },
  { id: 'gaspra', rock: 'S', name: 'Gaspra', kind: 'asteroid', parent: 'sun', mu: 126915, radius: 6100, color: 0x9a8c7c, dayHours: 7.042,
    elements: { a: 2.209978353670737 * AU, e: 0.1737374595425464, i: 4.10465496946464 * D, lan: 252.9672913251979 * D, argp: 130.0037637381037 * D, M0: 112.9508716440696 * D, epoch: 834235200.0 } },
  { id: 'vesta', rock: 'V', name: 'Vesta', kind: 'asteroid', parent: 'sun', mu: 1.72883e+10, radius: 261400, color: 0xb3aa9a, ...iauFields(IAU.vesta),
    elements: { a: 2.361365965127599 * AU, e: 0.09020374382834395, i: 7.143925545058711 * D, lan: 103.701293265032 * D, argp: 151.4686478221564 * D, M0: 81.19015607686903 * D, epoch: 834235200.0 } },
  { id: 'juno', rock: 'S', name: 'Juno', kind: 'asteroid', parent: 'sun', mu: 1.8e+09, radius: 123300, color: 0xa89f90, dayHours: 7.21,
    elements: { a: 2.670989527103278 * AU, e: 0.2556999836681878, i: 12.98659236598085 * D, lan: 169.8115953492418 * D, argp: 247.8950743075613 * D, M0: 262.7322944883855 * D, epoch: 834235200.0 } },
  { id: 'ceres', rock: 'C', name: 'Ceres', kind: 'dwarf', parent: 'sun', mu: 6.26284e+10, radius: 469700, color: 0x9a948c, ...iauFields(IAU.ceres),
    elements: { a: 2.765552595034094 * AU, e: 0.07969229514816586, i: 10.58802780183462 * D, lan: 80.24862682043221 * D, argp: 73.29421453021587 * D, M0: 274.4193463761342 * D, epoch: 834235200.0 } },
  { id: 'pallas', rock: 'C', name: 'Pallas', kind: 'asteroid', parent: 'sun', mu: 1.363e+10, radius: 256500, color: 0x9c9a96, dayHours: 7.8132214,
    elements: { a: 2.769559010737709 * AU, e: 0.2307000995648547, i: 34.93279321851542 * D, lan: 172.8866193357694 * D, argp: 310.9699161652136 * D, M0: 254.2496521742734 * D, epoch: 834235200.0 } },
  { id: 'ida', rock: 'S', name: 'Ida', kind: 'asteroid', parent: 'sun', mu: 2.75e+06, radius: 15700, color: 0x8f8880, dayHours: 4.634,
    elements: { a: 2.863348031699649 * AU, e: 0.04610962795708528, i: 1.130363094271507 * D, lan: 323.5366609419851 * D, argp: 113.2571826848795 * D, M0: 49.64769088009876 * D, epoch: 834235200.0 } },
  { id: 'psyche', rock: 'M', name: 'Psyche', kind: 'asteroid', parent: 'sun', mu: 1.601e+09, radius: 111000, color: 0x9d9690, dayHours: 4.196,
    elements: { a: 2.925720466462538 * AU, e: 0.1349324738201893, i: 3.098749116151128 * D, lan: 149.9753859305033 * D, argp: 230.0326782748359 * D, M0: 79.76939505329617 * D, epoch: 834235200.0 } },
  { id: 'interamnia', rock: 'C', name: 'Interamnia', kind: 'asteroid', parent: 'sun', mu: 5e+09, radius: 153200, color: 0x77726c, dayHours: 8.727,
    elements: { a: 3.056811711282865 * AU, e: 0.1550586536072489, i: 17.31528178196839 * D, lan: 280.1672242333686 * D, argp: 94.06172596616008 * D, M0: 221.144848377515 * D, epoch: 834235200.0 } },
  { id: 'hygiea', rock: 'C', name: 'Hygiea', kind: 'asteroid', parent: 'sun', mu: 7e+09, radius: 203600, color: 0x6f6a64, dayHours: 13.828,
    elements: { a: 3.150974033963701 * AU, e: 0.1067092741240963, i: 3.829529946447122 * D, lan: 283.1198927508594 * D, argp: 312.4242387344704 * D, M0: 252.0344242359649 * D, epoch: 834235200.0 } },
  { id: 'davida', rock: 'C', name: 'Davida', kind: 'asteroid', parent: 'sun', mu: 2.5e+09, radius: 135200, color: 0x6e6964, dayHours: 5.1297,
    elements: { a: 3.161792846903028 * AU, e: 0.1893732654213308, i: 15.94980163416854 * D, lan: 107.5541377792688 * D, argp: 336.5298509620977 * D, M0: 70.43603818535601 * D, epoch: 834235200.0 } },
  { id: 'pluto', rock: 'C', name: 'Pluto', kind: 'dwarf', parent: 'sun', mu: 8.696e+11, radius: 1.1883e+06, color: 0xc9b59a, ...iauFields(IAU.pluto),
    // Pluto: a mean orbit fitted to JPL Horizons over 1969-2030 (moonfits.ts PLUTO_FIT; 30" instead of the
    // osculating set's 10').
    elements: ephElements(satEph(PLUTO_FIT), 1.32712440018e20 + 8.696e11) },
  { id: 'haumea', rock: 'C', name: 'Haumea', kind: 'dwarf', parent: 'sun', mu: 2.674e+11, radius: 780000, color: 0xcfcac4, dayHours: 3.9154,
    elements: { a: 43.06029023650952 * AU, e: 0.1944430148898797, i: 28.20847393040364 * D, lan: 121.7860561329425 * D, argp: 240.6905472508661 * D, M0: 223.2104118812299 * D, epoch: 834235200.0 } },
  { id: 'quaoar', rock: 'C', name: 'Quaoar', kind: 'dwarf', parent: 'sun', mu: 8e+10, radius: 545000, color: 0xa87860, dayHours: 8.84,
    elements: { a: 43.15617622670811 * AU, e: 0.03520019261837198, i: 7.991575800732639 * D, lan: 188.9191248092036 * D, argp: 163.209046106457 * D, M0: 292.8487574842713 * D, epoch: 834235200.0 } },
  { id: 'makemake', rock: 'C', name: 'Makemake', kind: 'dwarf', parent: 'sun', mu: 2.07e+11, radius: 715000, color: 0xc9a78c, dayHours: 22.8266,
    elements: { a: 45.57093317300052 * AU, e: 0.1588889953992523, i: 29.02785603743067 * D, lan: 79.2948338209406 * D, argp: 297.0922733397207 * D, M0: 169.9379962048232 * D, epoch: 834235200.0 } },
  { id: 'gonggong', rock: 'C', name: 'Gonggong', kind: 'dwarf', parent: 'sun', mu: 1.17e+11, radius: 615000, color: 0xa04a3a, dayHours: 22.4,
    elements: { a: 66.86666567773766 * AU, e: 0.5042510000302973, i: 30.89906721170288 * D, lan: 336.8383156185827 * D, argp: 206.6232839773693 * D, M0: 111.664541568459 * D, epoch: 834235200.0 } },
  { id: 'eris', rock: 'C', name: 'Eris', kind: 'dwarf', parent: 'sun', mu: 1.108e+12, radius: 1.163e+06, color: 0xd8d6d0, dayHours: 25.9,
    elements: { a: 67.93394687853566 * AU, e: 0.4382385347971672, i: 43.9258279471791 * D, lan: 36.00477044417249 * D, argp: 150.7949235840312 * D, M0: 211.774434275007 * D, epoch: 834235200.0 } },
  { id: 'sedna', rock: 'C', name: 'Sedna', kind: 'dwarf', parent: 'sun', mu: 6.98931e+10, radius: 500000, color: 0xb0553a, dayHours: 10.273,
    elements: { a: 543.7195289104732 * AU, e: 0.8598824585187618, i: 11.92527582847476 * D, lan: 144.5061662673739 * D, argp: 311.0987725939751 * D, M0: 358.5956944005428 * D, epoch: 834235200.0 } },
];
