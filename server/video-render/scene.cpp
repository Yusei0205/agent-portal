// Optional CPU backend for headless multi-mesh rendering. Input is the existing
// triangle mesh and camera matrices. Only this trusted source is compiled.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <thread>
#include <vector>
using namespace std;
namespace {
float sat(float x) { return clamp(x, 0.f, 1.f); }
float smooth(float x) {
    x = sat(x);
    return x * x * (3 - 2 * x);
}
float sq(float x) { return x * x; }
float hash2(int x, int y) {
    uint32_t n = uint32_t(x) * 1597334677u + uint32_t(y) * 3812015801u;
    n = (n ^ (n >> 16)) * 2246822519u;
    return float(n ^ (n >> 13)) * 2.3283064e-10f;
}
float noise(float x, float y) {
    x = fmodf(x, 1048576.f);
    y = fmodf(y, 1048576.f);
    int i = floorf(x), j = floorf(y);
    float a = smooth(x - i), b = smooth(y - j);
    return (1 - b) * ((1 - a) * hash2(i, j) + a * hash2(i + 1, j)) +
           b * ((1 - a) * hash2(i, j + 1) + a * hash2(i + 1, j + 1));
}
struct V {
    float x, y, z;
    V operator+(V a) const { return {x + a.x, y + a.y, z + a.z}; }
    V operator*(float s) const { return {x * s, y * s, z * s}; }
    float dot(V a) const { return x * a.x + y * a.y + z * a.z; }
    V unit() const { return *this * (1 / sqrtf(max(1.e-9f, dot(*this)))); }
};
V matrix(const float *m, V p, float w) {
    auto row = [=](int i) { return m[i] * p.x + m[i + 1] * p.y + m[i + 2] * p.z + m[i + 3] * w; };
    return {row(0), row(4), row(8)};
}
struct Vertex {
    V screen, local, normal;
};
struct Pixel {
    float depth;
    V local, normal;
    int part;
};

void triangle(Pixel *pixels, int w, int h, Vertex a, Vertex b, Vertex c, int part) {
    V u = b.screen + a.screen * (-1), v = c.screen + a.screen * (-1);
    float det = u.x * v.y - u.y * v.x;
    if (abs(det) < 1.e-7f)
        return;
    int x0 = max(0, int(min({a.screen.x, b.screen.x, c.screen.x})));
    int x1 = min(w - 1, int(max({a.screen.x, b.screen.x, c.screen.x})));
    int y0 = max(0, int(min({a.screen.y, b.screen.y, c.screen.y})));
    int y1 = min(h - 1, int(max({a.screen.y, b.screen.y, c.screen.y})));
    for (int y = y0; y <= y1; y++)
        for (int x = x0; x <= x1; x++) {
            float dx = x + .5f - a.screen.x, dy = y + .5f - a.screen.y;
            float s = (dx * v.y - dy * v.x) / det, t = (dy * u.x - dx * u.y) / det;
            if (s < 0 || t < 0 || s + t > 1)
                continue;
            float l = (1 - s - t) * a.screen.z, m = s * b.screen.z, n = t * c.screen.z, z = l + m + n;
            Pixel &p = pixels[y * w + x];
            if (z <= p.depth)
                continue;
            p = {z, (a.local * l + b.local * m + c.local * n) * (1 / z),
                 a.normal * l + b.normal * m + c.normal * n, part};
        }
}
V ocean(float x, float y, float time, float strength, float beams) {
    float dx = x + .28f * sin(.44f * time + .9f), r = y + .09f;
    float sun = expf(-2.6f * sqrtf(dx * dx + 1.8f * y * y));
    float angle = atan2f(dx, r + .18f);
    float ray = .62f * noise(8 * angle + .12f * time, 2 * y + .18f * time) +
                .38f * noise(36 * angle - .25f * time, .12f * time);
    float light = beams * sun * sq(ray) * (.4f + .6f * noise(68 * angle, .31f * time + y));
    V color = V{1, 15, 32} + V{2, 80, 95} * sq(1 - y) + V{110, 172, 165} * light;
    if (y < .39f) {
        float u = x * 3 / r, v = 2.5f / r;
        float a = noise(u + .61f * time, v - .29f * time);
        float b = noise(u * 2.3f + a * 2, v * 2.4f + .47f * time);
        float f = .63f * a + .27f * b + .1f * noise(u * 6 - time, v * 7 + b * 3);
        float slope = strength * (f - .5f);
        float shine = smooth(.5f + 4 * slope - .7f * abs(dx));
        float pool = expf(-7 * dx * dx - 17 * y * y);
        float top = smooth((.37f - y + .12f * slope) * 4);
        color = color + V{40, 70, 78} * (top * slope) + V{175, 177, 162} * (pool * top * shine);
    }
    float px = x * 40 + time * .2f, py = y * 40 - time * .09f;
    if (hash2(floorf(px), floorf(py)) > .95f)
        color = color + V{65, 88, 90} * expf(-1100 * (sq(px - floorf(px) - .5f) + sq(py - floorf(py) - .5f)));
    return color;
}
V skin(const Pixel &p, float time) {
    V n = p.normal.unit();
    if (n.z < 0)
        n = n * (-1);
    float x = p.local.x, y = p.local.y, z = abs(p.local.z);
    float jaw = -.052f + .032f * smooth((x - .32f) / .18f) + .004f * sin(33 * x);
    float m = (x - .292f) / .059f;
    float patch = sq(m) + sq((y - .017f - .28f * (x - .292f)) * (1 + .33f * m) / .019f);
    float flank = sq((x + .15f) / .105f) + sq((y + .042f + .24f * (x + .15f)) / .016f);
    float white = p.part ? 0 : max(smooth(.5f + (jaw - y) * 260), smooth((1 - min(patch, flank)) * 7));
    float saddle = p.part ? 0 : expf(-sq((x + .106f + .9f * (y - .045f)) / .038f) - sq((y - .061f) / .037f));
    float grain = noise(x * 50 + z * 15, y * 61) + .45f * noise(x * 180, y * 210);
    float ripple = noise(x * 15 + .54f * time, z * 17 + y * 12 + .23f * time);
    float light = sat(n.dot({-.37f, .88f, .29f}));
    float rim = sq(1 - n.z), sheen = powf(sat(n.dot({-.21f, .56f, .80f})), 14);
    float diffuse = .65f + .31f * light + .13f * ripple;
    V color = V{5, 15, 24} + V{11, 25, 34} * (light * (.38f + grain * .4f) + rim) +
              V{43, 67, 79} * (sheen * (.47f + ripple) + .54f * saddle) +
              V{135, 192, 195} * (white * diffuse);
    if (!p.part) {
        float eye = sq((x - .363f) / .008f) + sq((y + .012f) / .005f);
        float line = abs(y - jaw - .008f + .01f * smooth((x - .39f) / .10f));
        color = color * (1 - .85f * smooth((x - .34f) * 18) * smooth((.002f - line) * 760));
        color = color * (1 - .84f * smooth((1 - eye) * 3)) + V{130, 175, 180} * expf(-eye * 18);
    }
    return color;
}
} // namespace

// Each draw carries a mesh, object-to-camera and normal transforms, plus a
// fixed-size material record. All pointers stay owned by the frame in Python.
struct Draw {
    const float *mesh;
    int count;
    const float *matrix, *normal, *material;
};
V rgb(const float *a) { return {a[0], a[1], a[2]}; }
V tint(V a, V b, float mix) { return a * (1 - mix) + b * mix; }
V backdrop(float u, float v, float time, const float *scene) {
    if (scene[0] == 2)
        return ocean(u, v, time * scene[8], scene[7], scene[9]);
    V sky = rgb(scene + 1), base = rgb(scene + 4);
    V c = tint(sky, base, smooth(v));
    float pool = expf(-3.6f * (sq(u + .13f) + sq(v - .57f)));
    if (scene[0] == 1) {
        float x = u * 168 + time * .8f, y = v * 168;
        float star = hash2(floorf(x), floorf(y));
        float mist = noise(u * 4, v * 4) * noise(u * 9 + .04f * time, v * 9);
        c = c + V{38, 26, 62} * mist;
        if (star > .97f)
            c = c + V{204, 221, 255} * expf(-18 * (sq(x - floorf(x) - .5f) + sq(y - floorf(y) - .5f)));
        return c;
    }
    return c * (.63f + .52f * pool) + V{17, 19, 23} * pool;
}
V shade(const Pixel &p, const float *m, const float *layers, float time, float occlusion) {
    V n = p.normal.unit(), q = p.local;
    if (n.z < 0)
        n = n * (-1);
    V base = rgb(m);
    float grain = m[5], x = q.x * grain, y = q.y * grain, z = q.z * grain;
    float f = noise(x * 6 + z * 3, y * 6) + .35f * noise(z * 17 + x * 22, y * 24);
    int texture = int(m[4]);
    if (texture == 1)
        base = base * (1 - .67f * powf(1 - abs(sin(8 * x + f * 14)), 3));
    if (texture == 2)
        base = base * (.46f + .54f * abs(sin(64 * sqrtf(x * x + z * z) + f * 9)));
    if (texture == 3)
        base = base * (.84f + .16f * sin(95 * y + 2 * sin(58 * x)));
    if (texture == 4)
        base = base * (.53f + .55f * f + .16f * noise(x * 150 + z * 87, y * 150));
    float rim = sq(1 - sat(n.z));
    if (texture == 5)
        base = base + V{90, 90, 90} * rim;
    for (int k = 0; k < int(layers[0]); k++) {
        const float *a = layers + 1 + 9 * k;
        float phase = q.dot(rgb(a)) + time * a[3];
        float mask = a[4] == 0 ? .5f + .5f * sin(phase) : a[4] == 1 ? noise(phase + q.z * 4, q.y * 4) : rim;
        base = tint(base, rgb(a + 5), a[8] * mask);
    }
    int surface = int(m[3]);
    if (surface == 3)
        return base * 1.45f + V{45, 45, 45};
    float diffuse = sat(n.dot({-.48f, .72f, .51f}));
    V reflect = n * (2 * n.z) + V{0, 0, -1};
    float box = expf(-sq((reflect.x + .54f) * 6) - sq((reflect.y - .32f) * 1.6f));
    float edge = expf(-sq((reflect.x - .79f) * 10) - sq((reflect.y - .16f) * 1.4f));
    float top = expf(-sq((reflect.y - .82f) * 6));
    float spec = (.84f * box + .71f * edge + .56f * top);
    float key = powf(sat(n.dot({-.29f, .4f, .869f})), 95);
    V c = base * (.42f + .56f * diffuse + .13f * n.y) + V{28, 36, 58} * rim;
    if (surface == 0) {
        float brush = (noise(28 * x, 440 * y) - .5f) * .08f;
        c = base * (.26f + .29f * (reflect.y + 1) + .36f * rim + brush + .71f * spec) +
            V{120, 122, 127} * (spec * .65f + key);
    } else if (surface == 2)
        c = c + V{215, 227, 250} * (.52f * spec + key + .24f * rim);
    else
        c = c * (.96f + .07f * f);
    return c * (1 - .37f * occlusion);
}
float contact(const vector<Pixel> &pixels, int w, int h, int x, int y, float depth) {
    float d = 1 / depth, shadow = 0;
    for (int i = 0; i < 12; i++) {
        float r = (i + 2) * h * .0021f;
        int a = x + int(r * cos(i * 2.4f)), b = y + int(r * sin(i * 2.4f));
        if (a < 0 || a >= w || b < 0 || b >= h)
            continue;
        float z = pixels[b * w + a].depth;
        if (z > depth) {
            float dz = d - 1 / z;
            shadow += smooth((dz - .012f) * 20) * sat(1 - dz * .9f);
        }
    }
    return sat(shadow * .18f);
}

extern "C" int render_scene(uint8_t *out, uint8_t *mask, int w, int h, const Draw *draws, int size,
                            const float *projection, float time, float fade, const float *scene,
                            const float *layers, float focus, int grade) {
    if (w < 1 || h < 1 || w > 3840 || h > 3840 || w * h > 8294400 || size < 1 || size > 96)
        return 1;
    vector<Pixel> pixels(w * h);
    for (int index = 0; index < size; index++) {
        const Draw &draw = draws[index];
        const float *mesh = draw.mesh, *modelView = draw.matrix, *rig = draw.material + 7;
        int count = draw.count;
        if (count < 3 || count % 3)
            return 1;
        bool swimmer = draw.material[6] == 5;
        float beat = time * 2.45f + rig[0];
        for (int i = 0; i < count; i += 3) {
            Vertex v[3];
            bool visible = true;
            for (int j = 0; j < 3; j++) {
                const float *a = mesh + (i + j) * 9;
                V p = {a[0], a[1], a[2]}, n = {a[3], a[4], a[5]};
                v[j].local = p;
                if (swimmer) {
                    float s = max(0.f, .17f - p.x), phase = beat - 6.6f * s, wave = .205f * rig[1];
                    p.y += wave * s * s * sin(phase) + .008f * sin(beat);
                    n.x += n.y * wave * (2 * s * sin(phase) - 6.6f * s * s * cos(phase));
                    if (a[8] == 1)
                        p.y = .068f + (p.y - .068f) * rig[2];
                    if (a[8] == 2)
                        p.y += .023f * sin(beat * .58f + .6f) * smooth((abs(p.z) - .05f) / .13f);
                    if (a[8] == 3)
                        p.y += .41f * (p.x + .43f) * cos(phase) * rig[1];
                }
                V q = matrix(modelView, p, 1);
                if (!(q.z < -.1f)) {
                    visible = false;
                    break;
                }
                if (abs(q.x / q.z) > 100 || abs(q.y / q.z) > 100) {
                    visible = false;
                    break;
                }
                v[j].normal = matrix(draw.normal, n, 0);
                v[j].screen = {w * .5f * (1 - projection[0] * q.x / q.z - projection[2]),
                               h * .5f * (1 + projection[5] * q.y / q.z + projection[6]), -1 / q.z};
            }
            if (visible)
                triangle(pixels.data(), w, h, v[0], v[1], v[2],
                         index * 8 + (swimmer ? int(mesh[i * 9 + 8]) : 0));
        }
    }
    auto rows = [&](int start) {
        for (int y = start; y < h; y += 8)
            for (int x = 0; x < w; x++) {
                const Pixel &p = pixels[y * w + x];
                float u = (x - w * .5f) / h, v = float(y) / h;
                if (mask)
                    mask[y * w + x] = p.depth > 0;
                V c;
                if (!p.depth)
                    c = backdrop(u, v, time, scene);
                else {
                    const float *m = draws[p.part / 8].material;
                    if (m[6] == 5) {
                        Pixel whale = p;
                        whale.part %= 8;
                        c = skin(whale, time);
                    } else
                        c = shade(p, m, layers, time, contact(pixels, w, h, x, y, p.depth));
                    if (grade == 1) {
                        c.x *= 1.12f;
                        c.z *= .9f;
                    }
                    if (grade == 2) {
                        c.x *= .92f;
                        c.z *= 1.08f;
                    }
                }
                c = c * (fade * (1 - .12f * (u * u + sq(v - .5f))));
                auto dst = out + 3 * (y * w + x);
                dst[0] = clamp(c.x, 0.f, 255.f);
                dst[1] = clamp(c.y, 0.f, 255.f);
                dst[2] = clamp(c.z, 0.f, 255.f);
            }
    };
    vector<thread> threads;
    for (int i = 1; i < 8; i++)
        threads.emplace_back(rows, i);
    rows(0);
    for (auto &th : threads)
        th.join();
    if (focus > 0) {
        vector<uint8_t> source(out, out + 3 * w * h);
        for (int y = 0; y < h; y++)
            for (int x = 0; x < w; x++) {
                float depth = pixels[y * w + x].depth;
                int radius = depth ? int(smooth((abs(1 / depth - focus) - .65f) / 3.35f) * h * .004f) : 0;
                if (!radius)
                    continue;
                int sum[3] = {}, samples = 0;
                for (int j = max(0, y - radius); j <= min(h - 1, y + radius); j++)
                    for (int i = max(0, x - radius); i <= min(w - 1, x + radius); i++) {
                        for (int k = 0; k < 3; k++)
                            sum[k] += source[3 * (j * w + i) + k];
                        samples++;
                    }
                for (int k = 0; k < 3; k++)
                    out[3 * (y * w + x) + k] = sum[k] / samples;
            }
    }
    return 0;
}
