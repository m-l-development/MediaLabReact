/**
 * Portene nettlesertestene bruker. Standard som før (5181, 5190, 4180); kan settes per arbeidstre/agent med
 * ML_E2E_PORT, ML_E2E_LEGACY_PORT og ML_E2E_CSP_PORT, så flere kjøringer på samme maskin ikke deler server.
 */
export const APP_PORT = Number(process.env.ML_E2E_PORT || 5181)
export const LEGACY_PORT = Number(process.env.ML_E2E_LEGACY_PORT || 5190)
export const CSP_PORT = Number(process.env.ML_E2E_CSP_PORT || 4180)
