// Unit conversion using external APIs
// For factor-based types (length, mass, …): value * f + o = base unit
// For currency: use external exchange rate API
// GET returns the full catalog so clients don't hardcode unit lists.

import { logWarn, errMsg } from "../../log.js";

type UnitDef = { label: string; f: number; o?: number };
type ConvType = { label: string; units: Record<string, UnitDef> };

const U = (label: string, f: number, o = 0): UnitDef => ({ label, f, o });

const CONVERSION_TYPES: Record<string, ConvType> = {
  // Longueur (base : mètre)
  length: {
    label: 'Longueur',
    units: {
      meter: U('m', 1), kilometer: U('km', 1000), centimeter: U('cm', 0.01),
      millimeter: U('mm', 0.001), micrometer: U('µm', 0.000001), nanometer: U('nm', 0.000000001),
      picometer: U('pm', 0.000000000001), femtometer: U('fm', 0.000000000000001),
      decameter: U('dam', 10), hectometer: U('hm', 100), megameter: U('Mm', 1e6),
      gigameter: U('Gm', 1e9), petameter: U('Pm', 1e15),
      mile: U('mi', 1609.344), yard: U('yd', 0.9144), foot: U('ft', 0.3048),
      inch: U('in', 0.0254), 'nautical-mile': U('nmi', 1852),
      'light-year': U('al', 9.4607e15), 'astronomical-unit': U('ua', 1.496e11),
      parsec: U('pc', 3.086e16), angstrom: U('Å', 0.0000000001),
      furlong: U('fur', 201.168), chain: U('ch', 20.1168), rod: U('rd', 5.0292),
      fathom: U('ftm', 1.8288), hand: U('hand', 0.1016), thou: U('thou', 0.0000254)
    }
  },
  // Masse (base : kilogramme)
  mass: {
    label: 'Masse',
    units: {
      kilogram: U('kg', 1), gram: U('g', 0.001), milligram: U('mg', 0.000001),
      microgram: U('µg', 0.000000001), nanogram: U('ng', 0.000000000001),
      tonne: U('t', 1000), quintal: U('q', 100),
      pound: U('lb', 0.45359237), ounce: U('oz', 0.028349523125),
      stone: U('st', 6.35029318), carat: U('ct', 0.0002),
      grain: U('gr', 0.00006479891), dram: U('dr', 0.001771845195),
      hundredweight: U('cwt', 50.80234544), 'troy-ounce': U('oz t', 0.0311034768),
      pennyweight: U('dwt', 0.00155517384), slug: U('slug', 14.593902937)
    }
  },
  // Volume (base : mètre cube)
  volume: {
    label: 'Volume',
    units: {
      'cubic-meter': U('m³', 1), 'cubic-kilometer': U('km³', 1e9),
      'cubic-centimeter': U('cm³', 0.000001), 'cubic-millimeter': U('mm³', 0.000000001),
      liter: U('L', 0.001), milliliter: U('mL', 0.000001),
      'cubic-inch': U('in³', 0.0000163871), 'cubic-foot': U('ft³', 0.0283168),
      'cubic-yard': U('yd³', 0.764555),
      'gallon-us': U('gal US', 0.00378541), 'quart-us': U('qt US', 0.000946353),
      'pint-us': U('pt US', 0.000473176), 'cup-us': U('cup US', 0.000236588),
      'fluid-ounce-us': U('fl oz US', 0.0000295735), 'tablespoon-us': U('c. à s.', 0.0000147868),
      'teaspoon-us': U('c. à c.', 0.00000492892),
      'gallon-uk': U('gal UK', 0.00454609), 'quart-uk': U('qt UK', 0.00113652),
      'pint-uk': U('pt UK', 0.000568261), 'cup-uk': U('cup UK', 0.000284131),
      'fluid-ounce-uk': U('fl oz UK', 0.0000284131), 'tablespoon-uk': U('c. à s. UK', 0.0000177582),
      'teaspoon-uk': U('c. à c. UK', 0.00000591939),
      barrel: U('baril', 0.158987), bushel: U('boisseau', 0.0352391),
      peck: U('pichet', 0.00880977), 'dry-gallon': U('gal sec', 0.00440488),
      'dry-quart': U('qt sec', 0.00110122), 'dry-pint': U('pt sec', 0.00055061),
      cord: U('stère', 3.62456), 'cubic-fathom': U('ftm³', 6.11644),
      'board-foot': U('ft·po', 0.00235974)
    }
  },
  // Capacité / liquides (base : litre)
  capacity: {
    label: 'Capacité',
    units: {
      liter: U('L', 1), milliliter: U('mL', 0.001), 'cubic-meter': U('m³', 1000),
      'cubic-centimeter': U('cm³', 0.001), 'cubic-millimeter': U('mm³', 0.000001),
      'gallon-us': U('gal US', 3.78541), 'quart-us': U('qt US', 0.946353),
      'pint-us': U('pt US', 0.473176), 'cup-us': U('cup US', 0.236588),
      'fluid-ounce-us': U('fl oz US', 0.0295735), 'tablespoon-us': U('c. à s.', 0.0147868),
      'teaspoon-us': U('c. à c.', 0.00492892),
      'gallon-uk': U('gal UK', 4.54609), 'quart-uk': U('qt UK', 1.13652),
      'pint-uk': U('pt UK', 0.568261), 'cup-uk': U('cup UK', 0.284131),
      'fluid-ounce-uk': U('fl oz UK', 0.0284131), 'tablespoon-uk': U('c. à s. UK', 0.0177582),
      'teaspoon-uk': U('c. à c. UK', 0.00591939),
      barrel: U('baril', 158.987), bushel: U('boisseau', 35.2391),
      peck: U('pichet', 8.80977), 'dry-gallon': U('gal sec', 4.40488),
      'dry-quart': U('qt sec', 1.10122), 'dry-pint': U('pt sec', 0.55061),
      deciliter: U('dL', 0.1), centiliter: U('cL', 0.01), decaliter: U('daL', 10),
      hectoliter: U('hL', 100), kiloliter: U('kL', 1000), megaliter: U('ML', 1000000),
      drop: U('goutte', 0.00005), minim: U('minim', 0.0000616115),
      'fluid-dram': U('dram liq.', 0.00369669), gill: U('gill', 0.118294),
      'gill-uk': U('gill UK', 0.142065), jigger: U('jigger', 0.0443603),
      shot: U('shot', 0.0443603), fifth: U('fifth', 0.757082),
      magnum: U('magnum', 1.5), jeroboam: U('jéroboam', 3),
      rehoboam: U('rhoboam', 4.5), methuselah: U('Mathusalem', 6),
      salmanazar: U('Salmanazar', 9), balthazar: U('Balthazar', 12),
      nebuchadnezzar: U('Nabuchodonosor', 15), melchior: U('Melchior', 18)
    }
  },
  // Quantité / comptage (base : unité)
  quantity: {
    label: 'Quantité',
    units: {
      unite: U('u', 1), pair: U('paire', 2), trio: U('trio', 3),
      quartet: U('quatuor', 4), quintet: U('quintette', 5),
      sixain: U('sixaine', 6), septaine: U('septaine', 7), huitaine: U('huitaine', 8),
      douzaine: U('douz.', 12), vingtaine: U('vingt.', 20), centaine: U('cent.', 100),
      millier: U('millier', 1000), million: U('M', 1e6), milliard: U('Md', 1e9),
      gross: U('gross', 144), main: U('main', 500), ream: U('main (papier)', 500)
    }
  },
  // Température (affine : base = value*f + o en kelvin)
  temperature: {
    label: 'Température',
    units: {
      celsius: U('°C', 1, 273.15), fahrenheit: U('°F', 5 / 9, 255.37222222222222),
      kelvin: U('K', 1), rankine: U('°R', 5 / 9),
      'reaumur': U('°Ré', 1.25, 273.15), delisle: U('°De', -2 / 3, 373.15),
      newton: U('°N', 0.33, 273.15)
    }
  },
  // Vitesse (base : mètre/seconde)
  speed: {
    label: 'Vitesse',
    units: {
      'meter-per-second': U('m/s', 1), 'kilometer-per-second': U('km/s', 1000),
      'mile-per-second': U('mi/s', 1609.344),
      'kilometer-per-hour': U('km/h', 1 / 3.6), 'mile-per-hour': U('mph', 0.44704),
      'foot-per-second': U('ft/s', 0.3048), knot: U('kn', 0.5144444444444445),
      mach: U('Mach', 343), 'speed-of-light': U('c', 299792458)
    }
  },
  // Pression (base : pascal)
  pressure: {
    label: 'Pression',
    units: {
      pascal: U('Pa', 1), kilopascal: U('kPa', 1000), megapascal: U('MPa', 1e6),
      bar: U('bar', 100000), millibar: U('mbar', 100), hectopascal: U('hPa', 100),
      psi: U('psi', 6894.757293168), atmosphere: U('atm', 101325),
      'technical-atmosphere': U('at', 98066.5), mmhg: U('mmHg', 133.322387415),
      torr: U('Torr', 133.32236842105263), inhg: U('inHg', 3386.389)
    }
  },
  // Énergie (base : joule)
  energy: {
    label: 'Énergie',
    units: {
      joule: U('J', 1), kilojoule: U('kJ', 1000), megajoule: U('MJ', 1e6),
      gigajoule: U('GJ', 1e9), terajoule: U('TJ', 1e12),
      calorie: U('cal', 4.184), kilocalorie: U('kcal', 4184),
      'watt-hour': U('Wh', 3600), 'kilowatt-hour': U('kWh', 3.6e6),
      'megawatt-hour': U('MWh', 3.6e9), 'electronvolt': U('eV', 1.602176634e-19),
      btu: U('BTU', 1055.05585262), 'foot-pound': U('ft·lbf', 1.3558179483314),
      therm: U('thm', 1.05505585262e8), 'ton-of-tnt': U('t TNT', 4.184e9)
    }
  },
  // Puissance (base : watt)
  power: {
    label: 'Puissance',
    units: {
      watt: U('W', 1), kilowatt: U('kW', 1000), megawatt: U('MW', 1e6),
      gigawatt: U('GW', 1e9), horsepower: U('hp', 745.69987158227022),
      'metric-horsepower': U('ch', 735.49875), 'btu-per-hour': U('BTU/h', 0.29307107017222),
      'foot-pound-per-second': U('ft·lbf/s', 1.3558179483314)
    }
  },
  // Angle (base : degré)
  angle: {
    label: 'Angle',
    units: {
      degree: U('°', 1), radian: U('rad', 57.29577951308232), gradian: U('gon', 0.9),
      arcminute: U('′', 1 / 60), arcsecond: U('″', 1 / 3600),
      turn: U('tr', 360), mil: U('mil', 0.05625), quadrant: U('quadrant', 90),
      sextant: U('sextant', 60)
    }
  },
  // Temps (base : seconde)
  time: {
    label: 'Temps',
    units: {
      second: U('s', 1), millisecond: U('ms', 0.001), microsecond: U('µs', 0.000001),
      nanosecond: U('ns', 0.000000001), picosecond: U('ps', 0.000000000001),
      minute: U('min', 60), hour: U('h', 3600), day: U('jour', 86400),
      week: U('sem.', 604800), fortnight: U('15 j', 1209600),
      month: U('mois', 2629800), year: U('an', 31557600),
      decade: U('déc.', 315576000), century: U('siè.', 3155760000),
      millennium: U('millé.', 31557600000)
    }
  },
  // Surface (base : mètre carré)
  area: {
    label: 'Surface',
    units: {
      'square-meter': U('m²', 1), 'square-kilometer': U('km²', 1e6),
      'square-centimeter': U('cm²', 0.0001), 'square-millimeter': U('mm²', 0.000001),
      hectare: U('ha', 10000), are: U('a', 100), acre: U('ac', 4046.8564224),
      'square-foot': U('ft²', 0.09290304), 'square-inch': U('in²', 0.00064516),
      'square-yard': U('yd²', 0.83612736), 'square-mile': U('mi²', 2589988.110336)
    }
  },
  // Données (base : octet)
  data: {
    label: 'Données',
    units: {
      byte: U('o', 1), bit: U('bit', 0.125),
      kilobyte: U('kB', 1000), megabyte: U('MB', 1e6), gigabyte: U('GB', 1e9),
      terabyte: U('TB', 1e12), petabyte: U('PB', 1e15), exabyte: U('EB', 1e18),
      kibibyte: U('KiB', 1024), mebibyte: U('MiB', 1048576),
      gibibyte: U('GiB', 1073741824), tebibyte: U('TiB', 1099511627776),
      pebibyte: U('PiB', 1125899906842624)
    }
  },
  // Fréquence (base : hertz)
  frequency: {
    label: 'Fréquence',
    units: {
      hertz: U('Hz', 1), kilohertz: U('kHz', 1000), megahertz: U('MHz', 1e6),
      gigahertz: U('GHz', 1e9), terahertz: U('THz', 1e12),
      rpm: U('tr/min', 1 / 60), rps: U('tr/s', 1)
    }
  }
};

// Devises — la conversion passe par l'API de taux de change.
const CURRENCIES: [string, string][] = [
  ['EUR', '€'], ['USD', '$'], ['GBP', '£'], ['CHF', 'CHF'], ['JPY', '¥'],
  ['CAD', 'CA$'], ['AUD', 'A$'], ['NZD', 'NZ$'], ['HKD', 'HK$'], ['SGD', 'S$'],
  ['CNY', '¥ CN'], ['KRW', '₩'], ['INR', '₹'], ['PKR', '₨'], ['BDT', '৳'],
  ['LKR', '₨'], ['NPR', '₨'], ['THB', '฿'], ['VND', '₫'], ['IDR', 'Rp'],
  ['MYR', 'RM'], ['PHP', '₱'], ['BRL', 'R$'], ['MXN', 'MX$'], ['TRY', '₺'],
  ['ZAR', 'R'], ['NGN', '₦'], ['KES', 'KSh'], ['GHS', '₵'], ['EGP', 'ج.م'],
  ['MAD', 'د.م.'], ['DZD', 'دج'], ['TND', 'د.ت'], ['XOF', 'CFA'], ['XAF', 'FCFA'],
  ['SEK', 'kr'], ['NOK', 'kr'], ['DKK', 'kr'], ['PLN', 'zł'], ['CZK', 'Kč'],
  ['HUF', 'Ft'], ['RON', 'lei'], ['BGN', '\u043b\u0432'], ['UAH', '₴'], ['RUB', '₽'],
  ['ILS', '₪'], ['AED', 'د.إ'], ['SAR', 'ر.س'], ['QAR', 'ر.ق'], ['KWD', 'د.ك'],
  ['JOD', 'د.ا'], ['BHD', 'د.ب'], ['OMR', 'ر.ع.']
];

export async function convertUnits(env, type, value, from, to) {
  if (type === 'currency') {
    return await convertCurrency(env, value, from, to);
  }

  const typeDef = CONVERSION_TYPES[type];
  if (!typeDef) {
    throw new Error(`Unsupported conversion type: ${type}`);
  }

  const fromUnit = typeDef.units[from];
  const toUnit = typeDef.units[to];

  if (!fromUnit || !toUnit) {
    throw new Error(`Unsupported unit for type ${type}. From: ${from}, To: ${to}`);
  }

  // base = value * f + o  (o vaut 0 pour les conversions multiplicatives,
  // et porte l'offset pour la température)
  const baseValue = value * fromUnit.f + (fromUnit.o ?? 0);
  const result = (baseValue - (toUnit.o ?? 0)) / toUnit.f;

  return roundToPrecision(result, 12);
}

async function convertCurrency(env, value, from, to) {
  if (from === to) {
    return value;
  }

  // Use external exchange rate API
  // Using exchangerate-api.com (free tier available)
  try {
    const response = await fetch(`https://api.exchangerate-api.com/v4/latest/${from}`);

    if (!response.ok) {
      throw new Error('Failed to fetch exchange rates');
    }

    const data: any = await response.json();
    const rate = data.rates[to];

    if (!rate) {
      throw new Error(`Unsupported currency: ${to}`);
    }

    const result = value * rate;
    return roundToPrecision(result, 6);
  } catch (error) {
    logWarn("tools.currency.failed", { error: errMsg(error) });
    throw new Error('Failed to convert currency. Please try again later.');
  }
}

function roundToPrecision(value, decimals) {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

function conversionCatalog() {
  const types = Object.entries(CONVERSION_TYPES).map(([key, type]) => ({
    key,
    label: type.label,
    units: Object.entries(type.units).map(([id, unit]) => ({ id, label: unit.label }))
  }));
  types.push({
    key: 'currency',
    label: 'Monétaire',
    units: CURRENCIES.map(([id, label]) => ({ id, label }))
  });
  return { types };
}

export async function converterHandler(env, path, method, body) {
  if (method === 'GET') {
    return conversionCatalog();
  }
  if (method !== 'POST') {
    throw new Error('Method not allowed');
  }

  const { type, value, from, to } = body;

  if (!type || !value || !from || !to) {
    throw new Error('Missing required parameters: type, value, from, to');
  }

  const numValue = parseFloat(value);
  if (isNaN(numValue)) {
    throw new Error('Invalid value');
  }

  try {
    const result = await convertUnits(env, type, numValue, from, to);
    return { result: result.toString() };
  } catch (error) {
    throw new Error(`Conversion failed: ${error.message}`);
  }
}
