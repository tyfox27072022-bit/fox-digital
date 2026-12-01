(function () {
  var result = new URLSearchParams(location.search).get('stripe');
  var panel = document.querySelector('.content-panel');
  if (!panel || !result) return;
  var message = document.createElement('p');
  message.className = 'warning';
  message.setAttribute('role', 'status');
  message.textContent = result === 'success'
    ? 'Stripe Checkout is complete. Your invoice will update after Stripe confirms the payment.'
    : 'Checkout was not completed. You can reopen the secure payment link from your invoice.';
  panel.prepend(message);
})();
