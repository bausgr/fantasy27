/** Editable player fields (labels for the forms), in display order. */
export const PLAYER_FIELDS = [
  ['name', 'Name', 'text'],
  ['alias', 'Alias', 'text'],
  ['passportName', 'Passport first name', 'text'],
  ['passportSurname', 'Passport surname', 'text'],
  ['jerseyName', 'Jersey name', 'text'],
  ['abbreviatedName', 'Short name', 'text'],
  ['countryCode', 'Country code', 'text'],
  ['countryName', 'Country', 'text'],
  ['height', 'Height (cm)', 'number'],
  ['weight', 'Weight (kg)', 'number'],
  ['birthDate', 'Birth date', 'date'],
  ['birthCountryCode', 'Birth country code', 'text'],
  ['birthCountryName', 'Birth country', 'text'],
] as const;
export type PlayerFieldKey = (typeof PLAYER_FIELDS)[number][0];
export const PLAYER_KEYS = PLAYER_FIELDS.map(([key]) => key);
