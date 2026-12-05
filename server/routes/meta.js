import express from 'express';
import { store, COLLECTIONS } from '../db.js';
import { wrap } from '../util.js';
import { providerCatalog, aiReady, activeProvider, preferredProviderId } from '../ai/llm.js';
import { videoProviders, FREE_VIDEO_SECONDS, PREMIUM_VIDEO_SECONDS } from '../ai/video.js';
import { imageProviderStatus, STYLES } from '../ai/images.js';
import { researchProviderStatus } from '../ai/research.js';
import { paystackConfig, PLANS } from './billing.js';
import { MODES } from '../ai/prompts.js';

const router = express.Router();

const DEFAULT_FLAGS = {
  registrationOpen: true,
  chatEnabled: true,
  researchEnabled: true,
  imagesEnabled: true,
  videoEnabled: true,
  voiceEnabled: true,
  maintenanceNotice: ''
};

async function flags() {
  const doc = await store.get(COLLECTIONS.appSettings, 'features');
  return { ...DEFAULT_FLAGS, ...(doc || {}) };
}

router.get('/meta', wrap(async (req, res) => {
  res.json({
    app: {
      name: 'ABUMUSA NEXUS AI',
      tagline: 'Intelligence • Knowledge • Innovation • Faith',
      version: '1.0.0'
    },
    modes: Object.values(MODES).map(({ id, label, tagline, icon }) => ({ id, label, tagline, icon })),
    ai: {
      ready: aiReady(),
      preferred: preferredProviderId(),
      active: await activeProvider(),
      providers: providerCatalog()
    },
    video: {
      providers: videoProviders(),
      freeSeconds: FREE_VIDEO_SECONDS,
      premiumSeconds: PREMIUM_VIDEO_SECONDS
    },
    images: imageProviderStatus(),
    styles: STYLES,
    research: researchProviderStatus(),
    paystack: { ...paystackConfig(), plans: Object.values(PLANS).map((p) => ({ id: p.id, label: p.label, amount: p.amountKobo / 100, days: p.days, perks: p.perks })) },
    flags: await flags(),
    sources: {
      quran: 'AlQuran Cloud (api.alquran.cloud)',
      hadith: 'Hadith API dataset (fawazahmed0, jsDelivr)'
    }
  });
}));

export default router;
