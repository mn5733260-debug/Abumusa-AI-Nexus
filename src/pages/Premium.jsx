import React, { useEffect, useState } from 'react';
import { api, formatDate, timeAgo } from '../api.js';
import { useApp } from '../state.jsx';
import { Alert, Empty, Icon, Spinner } from '../components/ui.jsx';

export default function PremiumPage() {
  const { user, notify, refreshUser, meta } = useApp();
  const [config, setConfig] = useState(null);
  const [payments, setPayments] = useState([]);
  const [usage, setUsage] = useState(null);
  const [busyPlan, setBusyPlan] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState(null);
  const [verified, setVerified] = useState(false);

  const load = async () => {
    try {
      const [billing, history, video] = await Promise.all([
        api('/billing/config'),
        api('/billing/payments'),
        api('/video/usage')
      ]);
      setConfig(billing);
      setPayments(history.payments || []);
      setUsage(video.usage);
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  useEffect(() => {
    load();
    const params = new URLSearchParams(window.location.search);
    const reference = params.get('reference');
    if (params.get('billing') === 'verify' && reference) {
      (async () => {
        setVerifying(true);
        try {
          const data = await api('/billing/verify', { method: 'POST', body: { reference } });
          if (data.status === 'success') {
            setVerified(true);
            await refreshUser();
            await load();
            notify('Payment verified — premium is active.', 'success');
          } else {
            setVerifyError(data.message || 'This payment could not be verified.');
          }
        } catch (err) {
          setVerifyError(err.message);
        } finally {
          setVerifying(false);
          window.history.replaceState({}, '', `${window.location.pathname}#/premium`);
        }
      })();
    }
  }, []);

  async function checkout(planId) {
    setBusyPlan(planId);
    try {
      const data = await api('/billing/initialize', { method: 'POST', body: { planId } });
      if (data.authorizationUrl) {
        window.location.href = data.authorizationUrl;
      } else {
        notify('Paystack did not return a checkout URL. Try again.', 'error');
      }
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setBusyPlan(null);
    }
  }

  const plans = config?.plans?.length ? config.plans : meta?.paystack?.plans || [];
  const isPremium = user?.premium && (!user.premiumUntil || new Date(user.premiumUntil) > new Date());
  const used = usage?.usedSeconds ?? 0;
  const allowance = usage?.allowanceSeconds ?? 120;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <div className="eyebrow">Premium</div>
          <h1>{isPremium ? 'You are a Premium member' : 'Unlock more creation'}</h1>
          <p>
            Premium extends video generation to {meta?.video?.premiumSeconds || 900} seconds of footage, higher per-clip limits and
            priority access to new tools. Activation happens only after the server verifies the transaction with Paystack.
          </p>
        </div>
        <div className="card" style={{ minWidth: 250 }}>
          <div className="tiny muted" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }}>Your status</div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <span className={`chip ${isPremium ? 'accent' : ''}`}>{isPremium ? 'Premium' : 'Free'}</span>
            {user?.premiumUntil && <span className="tiny muted">until {formatDate(user.premiumUntil)}</span>}
          </div>
          <div className="meter" style={{ marginTop: 12 }}>
            <span style={{ width: `${Math.min(100, Math.round((used / allowance) * 100))}%` }} />
          </div>
          <div className="tiny muted" style={{ marginTop: 6 }}>{used}s of {allowance}s video used</div>
        </div>
      </header>

      {verifying && <Alert tone="info" title="Verifying payment">Confirming the transaction with Paystack…</Alert>}
      {verified && <Alert tone="success" title="Premium activated">Your payment was verified on the server and premium features are unlocked.</Alert>}
      {verifyError && <Alert tone="error" title="Verification failed">{verifyError}</Alert>}

      {config && !config.checkoutReady && (
        <Alert tone="warn" title="Checkout needs the Paystack secret key">
          {config.note} Add <code>PAYSTACK_SECRET_KEY</code> (your test secret key) in Settings → Environment variables. The public key is
          already configured and <strong>no premium is ever granted from the browser alone</strong>.
        </Alert>
      )}

      <div className="grid three">
        {plans.map((plan) => (
          <div key={plan.id} className={`card plan-card ${plan.id === 'premium_yearly' ? 'featured' : ''}`}>
            {plan.id === 'premium_yearly' && <div className="badge accent">Best value</div>}
            <h3 style={{ margin: '6px 0 2px' }}>{plan.label}</h3>
            <div className="plan-price">
              {config?.currency || 'NGN'} {Number(plan.amount).toLocaleString()}
              <span className="tiny muted"> / {plan.days} days</span>
            </div>
            <ul className="plan-perks">
              {(plan.perks || [
                'Extended video generation allowance',
                'Higher per-clip duration',
                'Priority provider routing'
              ]).map((perk, i) => (
                <li key={i}><Icon.Check size={13} /> {perk}</li>
              ))}
            </ul>
            <button
              className={`btn ${plan.id === 'premium_yearly' ? 'primary' : 'ghost'} block`}
              onClick={() => checkout(plan.id)}
              disabled={busyPlan === plan.id || !config?.checkoutReady || isPremium}
            >
              {busyPlan === plan.id ? <Spinner /> : <Icon.Crown size={15} />}
              {isPremium ? 'Active' : 'Pay with Paystack'}
            </button>
          </div>
        ))}
        {!plans.length && (
          <div className="card">
            <Empty icon="Crown" title="Loading plans">Fetching subscription options…</Empty>
          </div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>Payment history</h3>
          <span className="tiny muted">
            {config?.testMode ? 'Paystack test mode' : config?.secretConfigured ? 'Live mode' : 'Not configured'}
          </span>
        </div>
        {!payments.length && <Empty icon="Crown" title="No payments yet">Verified transactions appear here with their reference.</Empty>}
        <div className="col" style={{ gap: 6 }}>
          {payments.map((payment) => (
            <div key={payment.id} className="list-row" style={{ cursor: 'default' }}>
              <span className={`badge ${payment.status === 'success' ? 'ok' : ''}`}>{payment.status}</span>
              <span className="small mono" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>{payment.reference}</span>
              <span className="small">{payment.currency} {Number(payment.amount).toLocaleString()}</span>
              <span className="tiny muted">{timeAgo(payment.createdAt)}</span>
            </div>
          ))}
        </div>
      </div>

      <Alert tone="info" title="How activation works">
        Checkout is initialised on the server, Paystack redirects back with a reference, and the server verifies that reference directly with
        Paystack before premium is granted. A frontend success message, a screenshot or a typed reference can never unlock premium.
      </Alert>
    </div>
  );
}
