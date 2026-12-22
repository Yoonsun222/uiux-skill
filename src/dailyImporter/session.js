(() => {
  const {nonce,user} = window.dfSession;
  const request = window.fetch.bind(window);
  window.fetch = async (path, options = {}) => {
    if (new URL(path, location.href).origin !== location.origin) return request(path,options);
    const headers = new Headers(options.headers);
    if (nonce) headers.set('X-DeepFlow',nonce);
    const response = await request(path,{...options,headers});
    if (response.status === 401 && !window.hasPendingDaily?.()) location.replace('workspace');
    return response;
  };
  const channel = new BroadcastChannel('df-session-'+location.pathname.split('/')[1]);
  window.notifyAccountChange = () => channel.postMessage('change');
  window.signOut = async () => {
    await fetch('account',{method:'POST',body:JSON.stringify({action:'logout'})});
    notifyAccountChange();
    location.replace('workspace');
  };
  if (user) {
    addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
    channel.onmessage = () => location.reload();
    const reviewer = document.querySelector('#user');
    if (reviewer) {
      reviewer.value = user.name;
      reviewer.readOnly = true;
    }
  }
})();
