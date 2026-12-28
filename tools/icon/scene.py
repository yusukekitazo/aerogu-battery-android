import bpy,math,sys
from mathutils import Vector,Matrix
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
def mat(n,c,rough=.45,metal=0,coat=0):
    m=bpy.data.materials.new(n); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*[((v/255)/12.92 if v/255<=.04045 else ((v/255+.055)/1.055)**2.4) for v in c],1); b.inputs['Roughness'].default_value=rough; b.inputs['Metallic'].default_value=metal; b.inputs['Coat Weight'].default_value=coat; return m
M=dict(case=mat('case',(52,58,66),.38,.6),cover=mat('cover',(38,42,48),.5,.3),pcb=mat('pcb',(16,18,20),.6),cap=mat('cap',(222,227,232),.5),tb=mat('tb',(38,42,48),.45,.4),ball=mat('ball',(22,196,140),.14,0,1))
def stl(f,m,mx=None,angle=35):
    bpy.ops.wm.stl_import(filepath=f); o=bpy.context.selected_objects[0]; o.data.materials.clear(); o.data.materials.append(M[m])
    bpy.context.view_layer.objects.active=o
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=.002); bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))
    if mx: o.matrix_world=mx
    return o
def ball(x,y,z,r):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=96,ring_count=48,radius=r,location=(x,y,z)); o=bpy.context.object; o.data.materials.append(M['ball']); bpy.ops.object.shade_smooth(); return o
L=[(-x,y) for x in(50,66.5,83,99.5,116) for y in(-52.65,-69.15,-85.65)]+[(-40,-103.65),(-56.5,-103.65)]
R=[(-x,y) for x,y in L]
cap=stl('lak.stl','cap',angle=30); 
def half(side):
    out=[]
    if side=='R':
        out+=[stl('p2.stl','case'),stl('p3.stl','pcb'),stl('p4.stl','tb'),stl('aerogu34_battery_cover_right_v6.stl','cover'),stl('full/p1.stl','cover'),ball(75.84,-102.2,6.1,7),stl('full/p2.stl','pcb')]
    else: out+=[stl('p0.stl','case'),stl('p1.stl','pcb'),stl('aerogu34_battery_cover_left_v6.stl','cover'),stl('aerogu34_micon_cover_left_fdm.stl','cover')]
    for x,y in(R if side=='R' else L):
        o=cap.copy(); o.hide_render=False; sc.collection.objects.link(o); o.matrix_world=Matrix.Translation((x,y,4.4)); out.append(o)
    e=bpy.data.objects.new(side,None); sc.collection.objects.link(e)
    for o in out: o.parent=e
    return e
def area(loc,size,power,color=(1,1,1),target=(0,0,0)):
    d=bpy.data.lights.new('a','AREA'); d.size=size; d.energy=power; d.color=color; o=bpy.data.objects.new('a',d); sc.collection.objects.link(o); o.location=loc; o.rotation_euler=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler()
def cam(loc,target,scale,roll=0):
    c=bpy.data.cameras.new('c'); o=bpy.data.objects.new('c',c); sc.collection.objects.link(o); c.type='PERSP'; c.lens=scale; c.clip_end=5000; o.location=loc; q=(Vector(target)-Vector(loc)).to_track_quat('-Z','Y'); o.rotation_euler=(q@Matrix.Rotation(roll,3,'Z').to_quaternion()).to_euler(); sc.camera=o
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.75,.82,.95,1); w.node_tree.nodes['Background'].inputs[1].default_value=.55
sc.render.engine='CYCLES'; sc.cycles.samples=int(sys.argv[-1]) if sys.argv[-1].isdigit() else 24; sc.cycles.use_denoising=True; sc.render.film_transparent=True; sc.view_settings.view_transform='AgX'; sc.view_settings.look='AgX - Medium High Contrast'
sc.render.image_settings.color_mode='RGBA'
