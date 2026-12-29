// v0.6.1 FCM 推播 SW：firebase-messaging 背景通知 + 離線快取
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");
firebase.initializeApp({apiKey:"AIzaSyDaNALRrYySMqPIzu1XifyH0S5C-hwaXfU",authDomain:"pwa-push-lab-6657a.firebaseapp.com",projectId:"pwa-push-lab-6657a",messagingSenderId:"242340101161",appId:"1:242340101161:web:5eae38b53e7de5baf33038"});
const messaging=firebase.messaging();
messaging.onBackgroundMessage(payload=>{
  const n=(payload&&payload.notification)||{},d=(payload&&payload.data)||{};
  self.registration.showNotification(n.title||d.title||"賴恩的日語情境對決",{
    body:n.body||d.body||"回來跟賴恩練日語吧！",
    icon:"icons/icon-192.png",
    badge:"icons/icon-192.png",
    data:{url:d.url||n.click_action||"./"}
  });
});
const CACHE="poetlion-japanese-duel-v061";
const ASSETS=["./","./index.html","./manifest.webmanifest","./icons/icon.svg","./icons/icon-192.png","./icons/icon-512.png","./icons/icon-maskable-512.png","./icons/apple-touch-icon.png"];
self.addEventListener("install",e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting()));});
self.addEventListener("activate",e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim()));});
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
self.addEventListener("notificationclick",e=>{
  e.notification.close();
  const target=new URL((e.notification.data&&e.notification.data.url)||"./",self.registration.scope).href;
  e.waitUntil(clients.matchAll({type:"window",includeUncontrolled:true}).then(list=>{
    for(const c of list){if(c.url.startsWith(self.registration.scope)&&"focus" in c)return c.focus();}
    return clients.openWindow(target);
  }));
});
