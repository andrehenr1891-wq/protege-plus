import { describe, expect, it } from 'vitest';
import {
  decryptCredentials,
  encryptCredentials,
  hashPassword,
  verifyHmacSignature,
  verifyPassword,
} from '@/lib/crypto';
import { formatBRL, formatDateBR, simulateConsortium } from '@/lib/format';
import crypto from 'node:crypto';

describe('PROTEGE+ — Testes Unitários de Segurança, Criptografia e Simulador', () => {
  it('hashPassword e verifyPassword usam scrypt com salt único e comparação segura', () => {
    const h1 = hashPassword('Protege@2026');
    const h2 = hashPassword('Protege@2026');
    expect(h1).not.toEqual(h2);
    expect(verifyPassword('Protege@2026', h1)).toBe(true);
    expect(verifyPassword('SenhaErrada', h1)).toBe(false);
  });

  it('encryptCredentials e decryptCredentials protegem segredos com AES-256-GCM', () => {
    process.env.CREDENTIALS_ENCRYPTION_KEY =
      '4f8a9c2e1b7d6035a2c4e8f19b3d57a9c1e3f5b7d9a1c3e5f7b9d1a3c5e7f901';
    const secretObj = { token: 'sk_live_partner_999', partner: 'horizonte' };
    const blob = encryptCredentials(secretObj);
    expect(blob.startsWith('v1:')).toBe(true);
    expect(blob).not.toContain('sk_live_partner_999');
    const decoded = decryptCredentials(blob);
    expect(decoded).toEqual(secretObj);
  });

  it('verifyHmacSignature valida assinatura HMAC-SHA256 de webhooks', () => {
    const body = JSON.stringify({ event: 'proposal.ready', protocol: 'PROT-2026-1' });
    const secret = 'whsec_test_protege_2026';
    const sig = 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex');
    expect(verifyHmacSignature(body, sig, secret)).toBe(true);
    expect(verifyHmacSignature(body, 'sha256=invalido', secret)).toBe(false);
  });

  it('simulateConsortium discrimina custos e identifica resultado como estimativa educativa BCB', () => {
    const res = simulateConsortium({
      creditValueReais: 300000,
      termMonths: 150,
      adminFeePct: 15,
      reserveFundPct: 2,
      insuranceMonthlyPct: 0.03,
      bidPercent: 25,
      embeddedBidPercent: 20,
    });

    expect(res.classification).toBe('ESTIMATIVA_EDUCATIVA');
    expect(res.creditValueCents).toBe(30000000);
    expect(res.adminFeeTotalCents).toBe(4500000);
    expect(res.reserveFundTotalCents).toBe(600000);
    expect(res.monthlyInstallmentCents).toBe(
      res.commonFundMonthlyCents +
        res.adminFeeMonthlyCents +
        res.reserveFundMonthlyCents +
        res.insuranceMonthlyCents
    );
    expect(res.embeddedBidAmountCents).toBe(6000000);
    expect(res.netCreditAfterEmbeddedBidCents).toBe(24000000);
    expect(res.disclaimer).toContain('Resolução BCB nº 285/2023');
    expect(res.disclaimer.toLowerCase()).toContain('não constitui proposta oficial');
  });

  it('formatBRL e formatDateBR respeitam padrão brasileiro BRL e DD/MM/AAAA', () => {
    expect(formatBRL(342000)).toContain('3.420,00');
    expect(formatDateBR('2026-12-31')).toBe('31/12/2026');
  });
});
