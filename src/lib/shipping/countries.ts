/**
 * The countries calo. ships to. This list is the only place that decides it: the checkout
 * form, the address search, the order API and the chatbot's shipping answer all read it.
 *
 * Founder decision 2026-12-10: Nigeria only for now. The US, the UK, Canada, Australia,
 * Ghana and South Africa are hidden until each is ready (shipping fee, carrier, payments).
 * To open a country, add it here in a reviewed change (an admin screen comes later).
 */
export interface ShippingCountry {
  /** ISO 3166-1 alpha-2, as stored on the address */
  code: string
  name: string
  /** Most Nigerian addresses have no postcode in use, so it is optional there */
  postcodeRequired: boolean
  /** When set, the buyer picks the state from this list and the API checks it */
  states?: readonly string[]
}

export const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'Federal Capital Territory',
  'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos',
  'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto',
  'Taraba', 'Yobe', 'Zamfara',
] as const

export const SHIPPING_COUNTRIES: readonly ShippingCountry[] = [
  { code: 'NG', name: 'Nigeria', postcodeRequired: false, states: NIGERIAN_STATES },
]

export function shippingCountry(code: string | null | undefined): ShippingCountry | undefined {
  return SHIPPING_COUNTRIES.find((c) => c.code === code)
}

/** Plain-language list for copy: "Nigeria", "Nigeria and Ghana", "A, B and C" */
export function shippingCountryNames(): string {
  const names = SHIPPING_COUNTRIES.map((c) => c.name)
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
