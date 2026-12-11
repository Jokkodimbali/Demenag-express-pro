import type { Settings } from '../../domain/model';

const imageKeys = ['paymentQr', 'invoiceLogo', 'invoiceStamp', 'invoiceSignature'] as const;

// Les listes de réservations arrivent sans les images du tarif figé :
// une image absente (et non retirée, qui vaut null) est reprise des paramètres actuels.
export function withCatalogueImages(settings: Settings, current?: Settings): Settings {
  const result = { ...settings } as Record<string, unknown>;
  for (const key of imageKeys)
    if (result[key] === undefined && current?.[key] !== undefined) result[key] = current[key];
  return result as unknown as Settings;
}
