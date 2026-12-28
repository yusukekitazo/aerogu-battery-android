exec(open('scene.py').read())
M['shield']=mat('shield',(176,184,192),.3,1)
r=half('R'); cap.hide_render=True
def box(x,y,z,x2,y2,z2,m):
    bpy.ops.mesh.primitive_cube_add(size=1,location=((x+x2)/2,(y+y2)/2,(z+z2)/2)); o=bpy.context.object; o.scale=(x2-x,y2-y,z2-z); bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); o.data.materials.append(M[m]); b=o.modifiers.new('b','BEVEL'); b.width=.4; b.segments=3; return o
import os
if os.path.exists('win.txt'):
    a=eval(open('win.txt').read()); box(a[0]+.6,a[1]+.6,2,a[2]-.6,a[3]-.6,5.0,'shield')

if True:
    x=(-117,-106.7,-106,-93.4)
    n=set(bpy.data.objects); box(x[0]+.6,x[1]+.6,2,x[2]-.6,x[3]-.6,5.0,'shield'); 
l=half('L'); cap.hide_render=True
for o in bpy.data.objects:
    if o.type=='MESH' and o.parent is None and o is not cap: o.parent=l if o.location.x<0 else r
def place(e,cx,cy,x,y,rot):
    e.matrix_world=Matrix.Translation((x,y,0))@Matrix.Rotation(rot,4,'Z')@Matrix.Translation((-cx,-cy,0))
sc.render.resolution_x=sc.render.resolution_y=int(os.environ.get('RES','512')); sc.cycles.samples=int(os.environ.get('SPP','24'))
def lights():
    c=(0,0,3)
    area((-140,130,300),160,2.6e6,(1,.97,.92),c); area((220,-90,150),120,8e5,(.8,.9,1),c); area((0,300,90),160,8e5,(1,1,1),c)
def shot(n,*a,**k): cam(*a,**k); sc.render.filepath=f'/home/claude/work/icon/o_{n}.png'; bpy.ops.render.render(write_still=True)


lights()
place(l,-78,-76,-15,38,0); place(r,78,-76,15,-39,0); bpy.context.view_layer.update()
if os.environ.get('FINAL'): shot('final',(0,-300,430),(0,-3,0),92,roll=-.26)
else:
    shot('g',(0,-300,430),(0,-3,0),92,roll=-.26)
    shot('j',(0,-240,460),(0,-3,0),92,roll=-.5)
    place(l,-78,-76,0,37.5,0); place(r,78,-76,0,-37.5,0); bpy.context.view_layer.update()
    shot('k',(0,-300,430),(0,-3,0),92,roll=-.3)
