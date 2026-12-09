(function(){
 const root=document.getElementById('hosting-root');
 const token=location.hash.slice(1);
 const api=window.FOX_API||'';
 const money=p=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(p/100);
 const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 async function request(path,method='GET',body){const options={method,headers:{}};if(body){options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}const r=await fetch(api+path,options);const d=await r.json();if(!r.ok)throw new Error(d.error||'Request failed');return d;}
 function showError(e){root.replaceChildren(el('p','hosting-error',e.message||'Could not load your hosting account.'));}
 async function render(){
  if(!/^[a-f0-9]{64}$/i.test(token)){root.replaceChildren(el('p','hosting-error','This private link is missing or invalid. Ask Fox Digital for a new customer link.'));return;}
  let d=await request('/api/public/hosting/site','POST',{token});
  if(new URLSearchParams(location.search).has('session_id')){
   for(let i=0;i<8&&!['active','trialing','past_due'].includes(d.site.subscription_status||'');i++){
    await new Promise(resolve=>setTimeout(resolve,1500));
    d=await request('/api/public/hosting/site','POST',{token});
   }
  }
  const s=d.site, plans=d.plans||[], usage=d.usage||{files:0,bytes:0};
  const plan=plans.find(p=>p.code===s.plan_code);
  const bytes=n=>n<1024? n+' B' : (n/1024).toFixed(1)+' KB';
  const statusText=({
   active:'Active',trialing:'Trial period',past_due:'Payment failed — grace period',unpaid:'Payment overdue — hosting paused',
   canceled:'Cancelled',incomplete:'Payment setup incomplete',incomplete_expired:'Checkout expired',paused:'Paused'
  })[s.subscription_status]||'Not subscribed';
  const inGrace=s.subscription_status==='past_due'&&s.grace_until&&new Date(s.grace_until)>new Date();
  const summary=el('section','hosting-card');
  summary.append(el('h2','',s.business_name+' website'),el('p','hosting-muted',s.title),
   el('p','', 'Hosted address: '+location.origin+'/hosted/'+s.slug+'/'),
   el('p','', 'Website status: '+(s.status==='active'?'Configured':'Unavailable')+' · Plan: '+(plan?.name||s.plan_code)),
   el('p','', 'Billing status: '+statusText+(s.current_period_end?' · Period ends '+new Date(s.current_period_end).toLocaleDateString('en-GB'):'')+(s.cancel_at_period_end?' · Cancellation scheduled at period end':'')));
  if(plan){
   summary.append(el('p','', 'Current usage: '+usage.files+' of '+plan.maxFiles+' files · '+bytes(usage.bytes)+' of '+bytes(plan.maxBytes)));
  }
  if(s.custom_domain){
   const domainStatus=s.custom_domain_status==='active'?'active':s.custom_domain_status||'pending';
   summary.append(el('p','', 'Custom domain: '+s.custom_domain+' · '+domainStatus));
   if(!['business','premium'].includes(s.plan_code))summary.append(el('p','hosting-muted','Your custom-domain mapping is retained but the custom domain is paused on this plan. Upgrade to Business or Premium to restore it.'));
  }
  if(s.subscription_status==='past_due'){
   summary.append(el('p','hosting-error',inGrace?'Your latest payment failed. Your website remains online during the 7-day grace period. Update your payment method before the grace period ends.':'Your payment grace period has ended. Hosting is paused until billing is brought up to date.'));
  } else if(s.subscription_status==='unpaid'||s.subscription_status==='canceled'){
   summary.append(el('p','hosting-error','Hosting is paused because the subscription is '+(s.subscription_status==='unpaid'?'unpaid':'cancelled')+'. Your stored website files and custom-domain mapping are retained.'));
  } else if(s.cancel_at_period_end){
   summary.append(el('p','hosting-muted','Your website remains available until the current billing period ends, unless billing status changes.'));
  }
  root.replaceChildren(summary);
  if(['active','trialing','past_due','unpaid'].includes(s.subscription_status||'')){
   const manage=el('section','hosting-card');
   manage.append(el('h2','','Billing'),el('p','hosting-muted',s.subscription_status==='past_due'||s.subscription_status==='unpaid'?'Open Stripe billing to update your payment method and resolve the outstanding payment.':'Manage your payment method or cancellation securely through Stripe.'));
   const btn=el('button','button','Manage billing');btn.type='button';btn.onclick=async()=>{btn.disabled=true;try{const r=await request('/api/public/hosting/portal','POST',{token});location.href=r.url;}catch(e){btn.disabled=false;manage.append(el('p','hosting-error',e.message));} };manage.append(btn);root.append(manage);
  } else {
   const section=el('section','hosting-card');section.append(el('h2','','Choose your hosting plan'),el('p','hosting-muted','Monthly billing. Secure checkout is handled by Stripe. Prices shown are the plan prices; VAT is not added by this checkout. Choose a plan that fits your current website size.'));
   const grid=el('div','hosting-plans');
   plans.forEach(p=>{const card=el('article','hosting-card hosting-plan');card.append(el('h3','',p.name),el('p','hosting-price',money(p.monthly)+'/month'),el('p','',p.description));const btn=el('button','button','Choose '+p.name);btn.type='button';btn.onclick=async()=>{btn.disabled=true;try{const r=await request('/api/public/hosting/checkout','POST',{token,planCode:p.code});root.replaceChildren(el('section','hosting-card'));const mount=el('div','');mount.id='hosting-checkout';root.firstChild.append(mount);const stripe=Stripe(r.publishableKey);const checkout=await stripe.initEmbeddedCheckout({clientSecret:r.clientSecret});checkout.mount('#hosting-checkout');}catch(e){btn.disabled=false;showError(e);}};card.append(btn);grid.append(card);});
   section.append(grid);root.append(section);
   if(s.subscription_status==='canceled'||s.subscription_status==='unpaid')section.append(el('p','hosting-muted','Starting a new subscription restores hosting after successful checkout. Files are not deleted when hosting is paused.'));
  }

  const domain=el('section','hosting-card');
  domain.append(el('h2','','Use your own domain'));
  if(!['business','premium'].includes(s.plan_code)){
   domain.append(el('p','hosting-muted','Custom domains are included with Business and Premium hosting. Contact Fox Digital to request a plan change; existing files are retained if you move to a smaller plan, but files over its limits will make the hosted site unavailable until it fits again.'));
  } else if(s.custom_domain){
   domain.append(el('p','hosting-muted','Requested domain: '+s.custom_domain+' · Status: '+s.custom_domain_status+'. Fox Digital will attach and activate it in Cloudflare. If the domain is pending, it is not live yet.'));
   if(d.domainCheck)domain.append(el('p','hosting-muted','To prove you own it, add a TXT record at your domain provider. Name: '+d.domainCheck.name+' · Value: '+d.domainCheck.value));
  } else {
   domain.append(el('p','hosting-muted','Request a custom domain such as www.yourbusiness.co.uk. Fox Digital must attach the hostname to its Cloudflare Worker before it can go live. The domain must be added to the Fox Digital Cloudflare account; DNS or registrar changes may be needed.'));
   const input=el('input');input.type='text';input.placeholder='www.yourbusiness.co.uk';input.autocomplete='url';input.setAttribute('aria-label','Custom domain');
   const submit=el('button','button','Request custom domain');submit.type='button';submit.onclick=async()=>{submit.disabled=true;try{await request('/api/public/hosting/domain','POST',{token,domain:input.value});await render();}catch(e){submit.disabled=false;domain.append(el('p','hosting-error',e.message));}};
   domain.append(input,submit);
  }
  root.append(domain);
 }
 render().catch(showError);
})();
