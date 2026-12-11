"""Constant-velocity Kalman filter for smoothing noisy phone GPS.

x and y are independent, so each axis runs its own 2-state filter
[position, velocity]. Measurement noise comes from the phone's reported
accuracy, so a bad fix (accuracy 15 m) moves the estimate much less than a
good one (accuracy 3 m).
"""
from dataclasses import dataclass


@dataclass
class _Axis:
    p: float          # position
    v: float = 0.0    # velocity
    ppp: float = 25.0  # covariance [[ppp, ppv], [ppv, pvv]]
    ppv: float = 0.0
    pvv: float = 25.0

    def predict(self, dt: float, q: float) -> None:
        self.p += self.v * dt
        q2 = q * q
        ppp = self.ppp + dt * (2 * self.ppv + dt * self.pvv) + q2 * dt ** 4 / 4
        ppv = self.ppv + dt * self.pvv + q2 * dt ** 3 / 2
        pvv = self.pvv + q2 * dt ** 2
        self.ppp, self.ppv, self.pvv = ppp, ppv, pvv

    def update(self, z: float, r: float) -> None:
        s = self.ppp + r
        k_p, k_v = self.ppp / s, self.ppv / s
        y = z - self.p
        self.p += k_p * y
        self.v += k_v * y
        ppp = (1 - k_p) * self.ppp
        ppv = (1 - k_p) * self.ppv
        pvv = self.pvv - k_v * self.ppv
        self.ppp, self.ppv, self.pvv = ppp, ppv, pvv


class Kalman2D:
    def __init__(self, accel_noise: float = 1.0):
        self.q = accel_noise  # m/s^2: how quickly a runner can change speed
        self._x: _Axis | None = None
        self._y: _Axis | None = None
        self._t: float | None = None

    def update(self, x: float, y: float, accuracy_m: float, t: float) -> tuple[float, float]:
        r = max(accuracy_m, 1.0) ** 2
        if self._x is None:
            self._x, self._y, self._t = _Axis(p=x, ppp=r), _Axis(p=y, ppp=r), t
            return x, y
        dt = max(t - self._t, 1e-3)
        self._t = t
        for axis, z in ((self._x, x), (self._y, y)):
            axis.predict(dt, self.q)
            axis.update(z, r)
        return self._x.p, self._y.p

    @property
    def speed(self) -> float:
        if self._x is None:
            return 0.0
        return (self._x.v ** 2 + self._y.v ** 2) ** 0.5


    # --------------------------------------------------- (de)serialisation
    def to_state(self) -> dict:
        axis = lambda a: None if a is None else [a.p, a.v, a.ppp, a.ppv, a.pvv]  # noqa: E731
        return {"q": self.q, "x": axis(self._x), "y": axis(self._y), "t": self._t}

    @classmethod
    def from_state(cls, st: dict) -> "Kalman2D":
        kf = cls(st["q"])
        if st["x"] is not None:
            kf._x, kf._y, kf._t = _Axis(*st["x"]), _Axis(*st["y"]), st["t"]
        return kf
