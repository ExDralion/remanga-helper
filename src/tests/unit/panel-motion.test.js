const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../../performance/panel-motion');
function fixture(){
 const doc=new EventTarget();doc.defaultView=new EventTarget();const frames=new Map(),classes=new Set();let measured=0,id=0;
 const handle=new EventTarget(),element={ownerDocument:doc,style:{left:'50%',top:'50%',right:'',bottom:'',transform:'translate(-50%,-50%)',transition:'',willChange:''},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)},getBoundingClientRect:()=>{measured++;return {left:300,top:100,width:500,height:400};}};
 const finished=[],motion=create({requestFrame:fn=>{frames.set(++id,fn);return id;},cancelFrame:id=>frames.delete(id),getViewport:()=>({width:1200,height:850})});
 const dispatch=(type,x=0,y=0,pointerId=1)=>{const e=new Event(type,{cancelable:true});Object.assign(e,{clientX:x,clientY:y,pointerId});doc.dispatchEvent(e);};
 const start=(threshold=0)=>motion.start({button:0,pointerId:1,clientX:350,clientY:120,currentTarget:handle},{element,threshold,onFinish:(...args)=>finished.push(args)});
 const flush=()=>{const todo=[...frames.values()];frames.clear();todo.forEach(fn=>fn());};
 return {motion,element,doc,handle,classes,frames,finished,start,dispatch,flush,measured:()=>measured};
}
test('a burst of pointer events performs one composited update and no per-move geometry measurements',()=>{
 const x=fixture();x.start();for(let n=1;n<=100;n++)x.dispatch('pointermove',350+n,120+n);
 assert.equal(x.frames.size,1);assert.equal(x.measured(),1);assert.equal(x.element.style.left,'50%');
 x.flush();assert.equal(x.element.style.transform,'translate3d(100px,100px,0)');assert.equal(x.element.style.left,'300px');
 x.dispatch('pointermove',500,270);x.dispatch('pointerup',510,280);
 assert.equal(x.element.style.left,'460px');assert.equal(x.element.style.top,'260px');assert.equal(x.element.style.transform,'none');
 assert.equal(x.frames.size,0);assert.equal(x.motion.active,false);assert.equal(x.finished.length,1);assert.equal(x.measured(),1);
});
test('a launcher click below the drag threshold keeps its original position and transform',()=>{
 const x=fixture();x.start(4);x.dispatch('pointermove',352,121);x.dispatch('pointerup',352,121);
 assert.equal(x.element.style.left,'50%');assert.equal(x.element.style.transform,'translate(-50%,-50%)');assert.equal(x.finished[0][1].moved,false);
});
test('cancel and window blur commit the last pointer position without jumping to zero or keeping a stuck drag',()=>{
 for(const type of ['pointercancel','blur']){
  const x=fixture();x.start();x.dispatch('pointermove',400,150);
  if(type==='blur')x.doc.defaultView.dispatchEvent(new Event('blur'));else x.dispatch(type);
  assert.equal(x.element.style.left,'350px');assert.equal(x.element.style.top,'130px');assert.equal(x.motion.active,false);
  x.dispatch('pointermove',800,800);assert.equal(x.frames.size,0);assert.equal(x.finished.length,1);
 }
});
test('another pointer or nested gesture cannot replace or finish the current drag',()=>{
 const x=fixture();x.start();assert.equal(x.start(),false);x.dispatch('pointermove',800,800,2);x.dispatch('pointerup',800,800,2);
 assert.equal(x.motion.active,true);assert.equal(x.frames.size,0);x.dispatch('pointerup',350,120);assert.equal(x.motion.active,false);
});
