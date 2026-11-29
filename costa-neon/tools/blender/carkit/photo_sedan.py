# Sedán (Delta GL): sedán mediano de tres volúmenes calcado de una foto real (VW Passat B8 sedán, panorámica
# docklands_02 de Poly Haven, Dublín). Medidas de fábrica: largo 4,767 m, ancho 1,832 m, alto 1,456 m,
# batalla 2,791 m, trochas 1,584/1,568 m, llantas de 18" con 235/45 R18. Sin logos ni letras de la marca.
import copy
from .designs import SEDAN, band, _arc

D = copy.deepcopy(SEDAN)
D.update(
    name='sedan',
    wb=2.791, wr=0.330, track=1.576, tire_w=0.235,
    wheel=dict(style='double5', rim_d=0.4572, tire_w=0.235, face='machined', paint=(0.30, 0.31, 0.32), spoke_w=(0.010, 0.017)),
)
DESIGN = D
