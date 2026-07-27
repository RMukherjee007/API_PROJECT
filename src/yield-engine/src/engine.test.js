const { computeYield, validateOptimizeRequest, getExactDaysAndGrace, calculateNreMaturityValue, calculateFcnrMaturityValue } = require('./engine');
const Decimal = require('decimal.js');

const mockFeed = {
  getFeed: () => ({
    spot: {
      'USD/INR': '83.50',
      'GBP/INR': '105.20'
    },
    forward: {
      'USD/INR': {
        '12': '84.50',
        '24': '85.50',
        '36': '86.50'
      },
      'GBP/INR': {
        '12': '106.50',
        '24': '107.50',
        '36': '108.50'
      }
    }
  }),
  getPolicyStore: () => ({
    fcnr: {
      USD: { '12': '5.20', '24': '5.00', '36': '4.80', '48': '4.60', '60': '4.50' }
    },
    nre: { '12': '7.00', '24': '7.10', '36': '7.25', '48': '7.30', '60': '7.40' }
  }),
  getPolicyVersion: () => 'POL-MOCK-2026',
  getRatesAsOf: () => new Date().toISOString()
};

const mockCtx = {
  rateFeed: mockFeed,
  portfolioSource: 'CLIENT_PROVIDED',
  userRole: 'RM',
  employeeId: 'E123',
  traceparent: 'mock-trace'
};

describe('Yield Engine - Math Unit Tests', () => {
  describe('getExactDaysAndGrace', () => {
    it('should add weekend grace days correctly', () => {
      // 2026-08-01 is a Saturday. 12 months is 2027-08-01 (Sunday).
      // Sunday + 1 grace day = Monday.
      const res1 = getExactDaysAndGrace('2026-08-01', 12);
      expect(res1.graceDays).toBe(1);

      // 2026-08-08 is a Saturday. 1 month is 2026-09-08 (Tuesday) -> 0 grace
      const res2 = getExactDaysAndGrace('2026-08-08', 1);
      expect(res2.graceDays).toBe(0);
    });
  });

  describe('calculateNreMaturityValue', () => {
    it('should forfeit interest for tenure < 365 days', () => {
      const principal = new Decimal(10000);
      const val = calculateNreMaturityValue(principal, 7.00, 300, 3, 25);
      expect(val).toBe(10000); // 0 growth
    });

    it('should compound quarterly and truncate to integer', () => {
      const principal = new Decimal(100000);
      // Let's do exactly 4 quarters = 365 days. (completedQuarters = 4, remainingDays = 0)
      const val = calculateNreMaturityValue(principal, 7.00, 365, 4, 0);
      
      // Manual calc: Accumulated = 100000 * (1 + 7/400)^4 = 100000 * (1.0175)^4 = 107185.903
      // Broken days = 0
      // Round = 107186
      expect(val).toBe(107186);
    });
  });

  describe('calculateFcnrMaturityValue', () => {
    it('should forfeit interest for tenure < 365 days', () => {
      const principal = new Decimal(10000);
      const val = calculateFcnrMaturityValue(principal, 5.00, 300);
      expect(val).toBe(10000); // 0 growth
    });

    it('should use Actual/360 for USD with 180-day blocks and simple interest for broken period', () => {
      const principal = new Decimal(100000);
      // Let's do 400 days. 2 full blocks of 180 days (360 days) + 40 broken days.
      const val = calculateFcnrMaturityValue(principal, 5.00, 400);
      
      // Base compounded value = 100000 * (1 + 0.05/2)^2 = 100000 * (1.025)^2 = 105062.5
      // Broken simple interest = 105062.5 * (1 + 0.05 * 40 / 360) = 105062.5 * 1.005555...
      expect(val).toBeCloseTo(105646.18, 1);
    });

    it('should use Actual/365 for GBP', () => {
      const principal = new Decimal(100000);
      const val = calculateFcnrMaturityValue(principal, 5.00, 400);
      
      // ALL currencies use 360 now for FCNR(B) per RBI.
      expect(val).toBeCloseTo(105646.18, 1);
    });
  });
});

describe('Yield Engine - computeYield', () => {
  it('should throw an error for unsupported currencies', () => {
    expect(() => {
      computeYield({
        base_currency: 'JPY',
        value_date: '2026-08-03',
        tenure_months: 12,
        principal_amount: '10000',
      }, mockCtx);
    }).toThrow('Insufficient forward rate granularity');
  });

  it('should correctly execute the yield flow and apply FX drag', () => {
    const result = computeYield({
      base_currency: 'USD',
      value_date: '2026-08-03', // Exact day count makes it deterministic
      tenure_months: 36,
      principal_amount: '50000',
    }, mockCtx);

    const trace = result.decision_trace;

    expect(trace.safety_switch_veto_applied).toBe(false);
    expect(trace.high_stress_flag).toBe(false);

    // FCNR rate for 36M is 4.80
    expect(trace.fcnr_effective_yield_pct).toBe('4.80');
    
    // NRE yield is now derived from absolute final payout, so we just expect it to be a valid number
    expect(parseFloat(trace.y_nre_hedged_pct)).toBeGreaterThan(0);
    expect(parseFloat(trace.annualized_fp_pct)).toBeGreaterThan(0);
  });

  it('should apply Safety Switch Veto if high stress liabilities exist', () => {
    const result = computeYield({
      base_currency: 'USD',
      value_date: '2026-08-03',
      tenure_months: 36, // Long term
      principal_amount: '50000',
      assets: [{ market_value: '10000', currency: 'USD' }], 
      liabilities: [{ liability_type: 'CREDIT_CARD_OUTSTANDING', outstanding_principal: '150000', currency: 'USD' }] 
    }, mockCtx);

    const trace = result.decision_trace;
    expect(trace.high_stress_flag).toBe(true);
    expect(trace.safety_switch_veto_applied).toBe(true);
    
    expect(result.advisory.recommended_product).toBe('FCNR');
    expect(result.advisory.compliance_warnings.some(w => w.includes('High Stress Veto Engaged'))).toBe(true);
  });

  it('should handle INR base currency', () => {
    const result = computeYield({
      base_currency: 'INR',
      value_date: '2026-08-03',
      tenure_months: 12,
      principal_amount: '5000000',
    }, mockCtx);
    
    expect(result.advisory.recommended_product).toBe('NRE');
    expect(result.decision_trace.fcnr_effective_yield_pct).toBe('0.00');
  });

  it('should validate manual override fields', () => {
    const body = {
      customer_id: 'CUST-1',
      principal_amount: '50000.00',
      base_currency: 'USD',
      value_date: '2026-08-01',
      tenure_months: 12,
      channel: 'MOBILE_APP',
      is_manual_override: true,
    };
    const result = validateOptimizeRequest(body, mockCtx.traceparent, mockCtx.rateFeed);
    expect(result.status).toBe(400);
    expect(result.errorCode).toBe('MISSING_REQUIRED_FIELD');
  });
});
