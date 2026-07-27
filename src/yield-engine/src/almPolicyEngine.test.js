const { AlmPolicyEngine } = require('./almPolicyEngine');

describe('AlmPolicyEngine', () => {
  it('should return 0 ULR and no stress when there are no liabilities', () => {
    const stress = AlmPolicyEngine.calculateUserLiquidityStress({
      liabilities: [],
      totalLiabilitiesInr: 0,
      totalAssetsInr: 50000,
    });
    expect(stress.ulr).toBe(0);
    expect(stress.highRiskDebtFlag).toBe(false);
    expect(stress.isHighStress).toBe(false);
  });

  it('should calculate ULR correctly for a moderate stress user', () => {
    const stress = AlmPolicyEngine.calculateUserLiquidityStress({
      liabilities: [{ liability_type: 'HOME_LOAN', outstanding_principal_inr: 40000 }],
      totalLiabilitiesInr: 40000,
      totalAssetsInr: 100000, // ULR = 40000 / 100000 = 0.4
    });
    expect(stress.ulr).toBe(0.4);
    expect(stress.highRiskDebtFlag).toBe(false);
    expect(stress.isHighStress).toBe(false); // <= 1.2
  });

  it('should flag high stress if ULR > 1.2', () => {
    const stress = AlmPolicyEngine.calculateUserLiquidityStress({
      liabilities: [{ liability_type: 'HOME_LOAN', outstanding_principal_inr: 150000 }],
      totalLiabilitiesInr: 150000,
      totalAssetsInr: 100000, // ULR = 150000 / 100000 = 1.5
    });
    
    expect(stress.ulr).toBe(1.5);
    expect(stress.highRiskDebtFlag).toBe(false);
    expect(stress.isHighStress).toBe(true); // > 1.2
  });

  it('should flag high stress if high risk debt is over 10M, regardless of ULR', () => {
    const stress = AlmPolicyEngine.calculateUserLiquidityStress({
      liabilities: [{ liability_type: 'CREDIT_CARD_OUTSTANDING', outstanding_principal_inr: 15000000 }],
      totalLiabilitiesInr: 15000000,
      totalAssetsInr: 20000000, // ULR = 15M / 20M = 0.75
    });

    expect(stress.ulr).toBe(0.75);
    expect(stress.highRiskDebtFlag).toBe(true);
    expect(stress.isHighStress).toBe(true);
  });

  it('should handle zero assets but positive liabilities safely', () => {
    const stress = AlmPolicyEngine.calculateUserLiquidityStress({
      liabilities: [{ liability_type: 'HOME_LOAN', outstanding_principal_inr: 80000 }],
      totalLiabilitiesInr: 80000,
      totalAssetsInr: 0,
    });

    expect(stress.ulr).toBeGreaterThan(1.2); // Usually defaults to 999
    expect(stress.isHighStress).toBe(true);
  });
});
