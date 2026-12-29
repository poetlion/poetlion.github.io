// v1.0.0-pwa 原生 push SW：不依賴外部 importScripts，逐檔快取容錯（單檔 404 不拖垮 install）
const CACHE="poetlion-japanese-conversation-v100";
const ASSETS=["./","./index.html","./manifest.webmanifest","./icons/icon.svg"];
self.addEventListener("install",e=>{
  e.waitUntil(caches.open(CACHE)
    .then(c=>Promise.allSettled(ASSETS.map(u=>c.add(u))))
    .then(()=>self.skipWaiting())
    .catch(()=>self.skipWaiting()));
});
self.addEventListener("activate",e=>{
  e.waitUntil(caches.keys()
    .then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k))))
    .then(()=>self.clients.claim()));
});
self.addEventListener("fetch",e=>{
  if(e.request.method!=="GET")return;
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{
    const net=fetch(e.request).then(res=>{
      if(res&&res.ok&&new URL(e.request.url).origin===self.location.origin){
        const copy=res.clone();caches.open(CACHE).then(c=>c.put(e.request,copy));
      }
      return res;
    }).catch(()=>hit);
    return hit||net;
  }));
});
// FCM web push 本質是 Web Push：原生 push 事件解析 notification/data 欄位
self.addEventListener("push",e=>{
  let p={};
  try{p=e.data?e.data.json():{};}catch(_){try{p={notification:{body:e.data.text()}};}catch(__){}}
  const n=p.notification||{},d=p.data||{};
  const title=n.title||d.title||"賴恩的日本會話";
  e.waitUntil(self.registration.showNotification(title,{
    body:n.body||d.body||"回來跟賴恩練日語吧！",
    icon:"icons/icon.svg",
    badge:"icons/icon.svg",
    data:{url:d.url||n.click_action||"./"}
  }));
});
self.addEventListener("pushsubscriptionchange",e=>{
  // 訂閱被瀏覽器輪換時通知頁面重新登記（頁面下次開啟也會 refresh）
  e.waitUntil(clients.matchAll({type:"window"}).then(list=>{
    list.forEach(c=>c.postMessage({type:"pj-push-subscription-change"}));
  }));
});
self.addEventListener("notificationclick",e=>{
  e.notification.close();
  const target=new URL((e.notification.data&&e.notification.data.url)||"./",self.registration.scope).href;
  e.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
    for(const c of list){if(c.url.startsWith(self.registration.scope)&&"focus" in c)return c.focus();}
    return clients.openWindow(target);
  }));
});
