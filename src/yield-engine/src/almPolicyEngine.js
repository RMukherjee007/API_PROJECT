const Decimal = require('decimal.js');

const HIGH_RISK_LOAN_TYPES = ['CREDIT_CARD_OUTSTANDING', 'PERSONAL_LOAN', 'UNSECURED_PERSONAL'];

class AlmPolicyEngine {
  /**
   * Calculates the user's liquidity stress for the Layer 2 Safety Switch.
   *
   * @param {Object} params
   * @param {Array} params.liabilities - List of customer liabilities/loans
   * @param {Decimal} params.totalLiabilitiesInr - Sum of all liabilities in INR
   * @param {Decimal} params.totalAssetsInr - Sum of all liquid assets in INR (excluding the new principal)
   * @returns {Object} { ulr: number, highRiskDebtFlag: boolean, isHighStress: boolean }
   */
  static calculateUserLiquidityStress({ liabilities, totalLiabilitiesInr, totalAssetsInr }) {
    const totalLiab = new Decimal(totalLiabilitiesInr || 0);
    const totalAss = new Decimal(totalAssetsInr || 0);

    let ulr = new Decimal(0);
    if (totalAss.gt(0)) {
      ulr = totalLiab.div(totalAss);
    } else if (totalLiab.gt(0)) {
      ulr = new Decimal(Infinity); // Infinity if there are liabilities but no assets
    }

    let highRiskDebtInr = new Decimal(0);
    if (liabilities && liabilities.length > 0) {
      for (const liab of liabilities) {
        if (HIGH_RISK_LOAN_TYPES.includes(liab.liability_type)) {
          highRiskDebtInr = highRiskDebtInr.plus(liab.outstanding_principal_inr || 0);
        }
      }
    }

    const highRiskDebtFlag = highRiskDebtInr.gt(10000000);
    const ulrNum = ulr.toDecimalPlaces(4).toNumber();
    
    // High Stress if ULR > 1.2 or they have massive high-risk debt
    const isHighStress = ulrNum > 1.2 || highRiskDebtFlag;

    return {
      ulr: ulrNum,
      highRiskDebtFlag,
      isHighStress
    };
  }
}

module.exports = { AlmPolicyEngine };
