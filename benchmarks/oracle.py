"""Independent decimal reference for synthetic advisory scenarios; no application imports."""
from datetime import date, timedelta
from decimal import Decimal as D, ROUND_HALF_UP, getcontext
import json,pathlib
getcontext().prec=40
out=pathlib.Path('benchmarks/results')
ccys='USD GBP EUR CAD AUD SGD JPY CHF HKD AED SAR QAR OMR BHD KWD INR'.split()
spots=dict(zip(ccys,map(D,'83.5 106.2 90.4 61.1 55.3 62 .55 94.8 10.69 22.73 22.26 22.93 216.88 221.48 272.1 1'.split())))
def cents(x): return str(x.quantize(D('.01'),rounding=ROUND_HALF_UP))
def make(currency,term,regime,risk,real=False):
    principal=D('250000')
    nth=ccys.index(currency)
    f_rate=D('3.10')+D(nth%5)/2+D(term)/120
    n_rate=D('6.4')+D(term)/120
    start=date(2030,1,15)
    maturity=date(start.year+term//12,start.month,start.day)
    grace=max(0,7-maturity.weekday()) if maturity.weekday()>=5 else 0
    days=(maturity-start).days+grace
    years=D(days)/365
    spot=spots[currency]
    fc=principal*(1+f_rate/200)**(days//180)*(1+f_rate*(days%180)/36000)
    inr=currency=='INR'
    native=principal if inr else principal*spot*D('.995')
    n_inr=(native*(1+n_rate/400)**(term//3)*(1+n_rate*grace/36500)).quantize(D(1),rounding=ROUND_HALF_UP)
    # Construct the synthetic FX forward from a specified annual target.
    # Recompute the oracle from its quoted, rounded rate (the shared input).
    target=f_rate+{'nre':D('1.0'),'tie':D('.02'),'fcnr':D('-1.0')}[regime]
    fwd=(n_inr/(principal*(1+target/100)**years*D('1.005'))).quantize(D('.000000001'))
    n_base=n_inr if inr else n_inr/(fwd*D('1.005'))
    hedged=(n_base/principal)**(1/years)*100-100
    asset,liab,kind={'safe':('1000000','200000','HOME_LOAN'),'threshold':('1000000','1200000','HOME_LOAN'),'above':('1000000','1200001','HOME_LOAN'),'debt':('40000000','10000001','PERSONAL_LOAN')}[risk]
    stress=D(liab)>D('1.2')*D(asset) or (kind=='PERSONAL_LOAN' and D(liab)>10000000)
    fc_comp, n_comp=f_rate,hedged
    if real: fc_comp=((1+f_rate/100)/D('1.02')-1)*100;n_comp=((1+hedged/100)/D('1.04')-1)*100
    pick='NRE' if inr else ('FCNR' if stress else ('EQUAL_YIELD' if abs(n_comp-fc_comp)<D('.15') else ('NRE' if n_comp>fc_comp else 'FCNR')))
    body=dict(customer_id='finance',principal_amount=cents(principal),base_currency=currency,value_date=start.isoformat(),tenure_months=term,channel='RM_PORTAL',branch_code='GIFT-01',assets=[dict(currency='INR',asset_type='SAVINGS_ACCOUNT',market_value=cents(D(asset)))],liabilities=[dict(currency='INR',liability_type=kind,outstanding_principal=cents(D(liab)))])
    if real:body.update(india_inflation_rate='4.00',foreign_inflation_rate='2.00')
    return dict(body=body,spot=str(spot),forward=str(fwd),fcnr=str(f_rate),nre=str(n_rate),regime=regime,risk=risk,real=real,expected=dict(product=pick,stress=stress,nreBase=cents(n_base),fcnrBase=None if inr else cents(fc),hedged=None if inr else cents(hedged)))
cases=[make(c,t,r,k,real) for c in ccys for t in [12,24,36,48,60] for r in ['nre','tie','fcnr'] for k in ['safe','threshold','above','debt'] for real in [False,True]]
(out/'finance-inputs.json').write_text(json.dumps(cases,separators=(',',':')))
