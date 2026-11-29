/**
 * PLACEHOLDER legal text. Have a lawyer review before launch: the Philippine Data Privacy
 * Act (RA 10173) requires a proper privacy notice and a designated Data Protection Officer.
 */
export const LEGAL_DOCS: Record<string, { title: string; body: string[] }> = {
  terms: {
    title: "Terms of Service",
    body: [
      "Tallyo provides point-of-sale software as a service. You are responsible for the accuracy of the prices, taxes and records you enter, and for your own compliance with BIR and local regulations.",
      "Tallyo is not yet a BIR-accredited CAS/POS. Receipts it prints are not official receipts and are marked as not valid for claiming input tax.",
      "You must keep your password and staff PINs confidential. You are responsible for activity under your account.",
      "Payments processed through PayMongo are subject to PayMongo's own terms. Tallyo does not hold your funds.",
      "These terms are a draft and will be replaced by the final version before general availability.",
    ],
  },
  privacy: {
    title: "Privacy Policy",
    body: [
      "We collect the information needed to run your account: your name, email, business details, and the sales, staff and inventory records you create.",
      "Senior Citizen and PWD names and ID numbers are stored only because the law requires them on discounted sales, and are visible only to your business.",
      "Payment gateway keys are stored encrypted. Staff PINs and passwords are stored only as one-way hashes.",
      "We do not sell your data. Data is hosted with our infrastructure providers (Supabase, Vercel) and is processed in line with the Data Privacy Act of 2012 (RA 10173).",
      "This policy is a draft. Contact the account owner's support channel for data requests until the final policy and Data Protection Officer contact are published.",
    ],
  },
};

