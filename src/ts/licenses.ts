export type CCLicenseTerms = 'by' | 'by-nc' | 'by-nc-sa' | 'by-sa' | 'by-nd' | 'by-nc-nd'

export const CCLicenseData: Record<string, { terms: CCLicenseTerms, label: string, privatePrompts?: boolean }> = {
    "CC BY 4.0": { terms: "by", label: "CC BY 4.0" },
    "CC BY-NC 4.0": { terms: "by-nc", label: "CC BY-NC 4.0" },
    "CC BY-NC-SA 4.0": { terms: "by-nc-sa", label: "CC BY-NC-SA 4.0" },
    "CC BY-SA 4.0": { terms: "by-sa", label: "CC BY-SA 4.0" },
    "CC BY-ND 4.0": { terms: "by-nd", label: "CC BY-ND 4.0" },
    "CC BY-NC-ND 4.0": { terms: "by-nc-nd", label: "CC BY-NC-ND 4.0" },
    "private": { terms: "by-nc-nd", label: "CC BY-NC-ND 4.0 + Private", privatePrompts: true },
}
