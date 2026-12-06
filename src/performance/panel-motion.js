/* Keep pointer movement off the layout path; commit coordinates once on release. */
(() => {
  function create({requestFrame=cb=>requestAnimationFrame(cb),cancelFrame=id=>cancelAnimationFrame(id),getViewport=()=>({width:innerWidth,height:innerHeight})}={}) {
    let session=null;
    function start(event,{element,threshold=0,clamp,onFinish}={}) {
      if(session||!element||event.button!==0||event.isPrimary===false)return false;
      const rect=element.getBoundingClientRect(),doc=element.ownerDocument,handle=event.currentTarget||element;
      const saved=Object.fromEntries(['left','top','right','bottom','transform','willChange','transition'].map(key=>[key,element.style[key]]));
      const current={element,handle,doc,pointerId:event.pointerId,x:event.clientX,y:event.clientY,rect,point:{left:rect.left,top:rect.top},frame:null,moved:false,painted:false};
      session=current;
      const point=(x,y)=>clamp?clamp(rect.left+x-current.x,rect.top+y-current.y,rect,getViewport()):{left:rect.left+x-current.x,top:rect.top+y-current.y};
      function paint(){
        current.frame=null;if(session!==current)return;
        if(!current.painted){
          element.style.left=`${rect.left}px`;element.style.top=`${rect.top}px`;
          element.style.right='auto';element.style.bottom='auto';element.style.transition='none';element.style.willChange='transform';
          element.classList.add('rh-moving');current.painted=true;
        }
        element.style.transform=`translate3d(${current.point.left-rect.left}px,${current.point.top-rect.top}px,0)`;
      }
      function move(e){
        if(session!==current||e.pointerId!==current.pointerId)return;
        if(!current.moved&&Math.hypot(e.clientX-current.x,e.clientY-current.y)<threshold)return;
        current.moved=true;current.point=point(e.clientX,e.clientY);
        if(e.cancelable)e.preventDefault();
        if(current.frame===null)current.frame=requestFrame(paint);
      }
      function finish(e){
        if(session!==current||(e.pointerId!=null&&e.pointerId!==current.pointerId))return;
        if(e.type==='pointerup'&&current.moved)current.point=point(e.clientX,e.clientY);
        if(current.frame!==null){cancelFrame(current.frame);current.frame=null;}
        doc.removeEventListener('pointermove',move,{capture:true});doc.removeEventListener('pointerup',finish,{capture:true});doc.removeEventListener('pointercancel',finish,{capture:true});
        handle.removeEventListener('lostpointercapture',finish);doc.defaultView?.removeEventListener('blur',finish);
        if(current.moved){
          // Same visual position, now represented by persistent layout coords.
          element.style.left=`${current.point.left}px`;element.style.top=`${current.point.top}px`;
          element.style.right='auto';element.style.bottom='auto';element.style.transform='none';
        }else if(current.painted){for(const key of ['left','top','right','bottom','transform'])element.style[key]=saved[key];}
        element.classList.remove('rh-moving');element.style.willChange=saved.willChange;element.style.transition=saved.transition;
        session=null;
        try{if(handle.hasPointerCapture?.(current.pointerId))handle.releasePointerCapture(current.pointerId);}catch{}
        onFinish?.(current.point,{moved:current.moved,cancelled:e.type!=='pointerup'});
      }
      doc.addEventListener('pointermove',move,{capture:true,passive:false});doc.addEventListener('pointerup',finish,true);doc.addEventListener('pointercancel',finish,true);
      handle.addEventListener('lostpointercapture',finish);doc.defaultView?.addEventListener('blur',finish);
      try{handle.setPointerCapture?.(event.pointerId);}catch{}
      return true;
    }
    return {start,get active(){return Boolean(session);}};
  }
  const api=create();api.create=create;globalThis.ReMangaPanelMotion=api;
  if(typeof module!=='undefined')module.exports=api;
})();
