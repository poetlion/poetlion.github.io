const CACHE="poetlion-japanese-duel-v060";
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
// v0.6.0 Web Push：顯示通知，點通知聚焦或開啟遊戲
self.addEventListener("push",e=>{
  let data={title:"賴恩的日語情境對決",body:"回來跟賴恩練日語吧！",url:"./"};
  try{const j=e.data?e.data.json():null;if(j)data=Object.assign(data,j);}
  catch(err){try{const t=e.data?e.data.text():"";if(t)data.body=t;}catch(e2){}}
  e.waitUntil(self.registration.showNotification(data.title,{
    body:data.body,
    icon:"icons/icon-192.png",
    badge:"icons/icon-192.png",
    data:{url:data.url||"./"}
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
