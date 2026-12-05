/* A tiny game loop with an Actor struct and a table of operations per kind. For types, field-access and
 * struct-recovery presets. */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct Actor Actor;
typedef struct { void (*update)(Actor *, int); void (*draw)(const Actor *); const char *kind; } ActorOps;
struct Actor {
    const ActorOps *ops;
    short state, team;
    int hp, maxHp;
    int x, y, vx, vy;
    char name[16];
    Actor *target;
};
enum { ALIVE = 1, DEAD = 5 };

void Actor_SetState(Actor *a, int s) { a->state = s; }

void Actor_UpdateHealth(Actor *a, int dmg) {
    int hp = a->hp - dmg;
    if (hp < 0) hp = 0;
    a->hp = hp;
    if (a->hp == 0 && a->state != DEAD) Actor_SetState(a, DEAD);
}

void Actor_Heal(Actor *a, int n) {
    a->hp += n;
    if (a->hp > a->maxHp) a->hp = a->maxHp;
}

void Actor_Move(Actor *a, int dt) {
    a->x += a->vx * dt;
    a->y += a->vy * dt;
}

void Actor_Seek(Actor *a) {
    if (!a->target) return;
    a->vx = (a->target->x - a->x) / 8;
    a->vy = (a->target->y - a->y) / 8;
}

static void Soldier_Update(Actor *a, int dt) { Actor_Seek(a); Actor_Move(a, dt); }
static void Turret_Update(Actor *a, int dt) {
    if (a->target && a->target->team != a->team) Actor_UpdateHealth(a->target, 3);
}
static void Actor_Draw(const Actor *a) {
    printf("%-8s %-10s hp=%3d/%3d at (%d, %d)\n", a->ops->kind, a->name, a->hp, a->maxHp, a->x, a->y);
}
const ActorOps SOLDIER = { Soldier_Update, Actor_Draw, "soldier" };
const ActorOps TURRET = { Turret_Update, Actor_Draw, "turret" };

Actor *Actor_New(const ActorOps *ops, const char *name, int team, int hp) {
    Actor *a = calloc(1, sizeof *a);
    a->ops = ops;
    strncpy(a->name, name, sizeof a->name - 1);
    a->team = team;
    a->hp = a->maxHp = hp;
    a->state = ALIVE;
    return a;
}

void World_Step(Actor **all, int n, int dt) {
    for (int i = 0; i < n; i++)
        if (all[i]->state != DEAD) all[i]->ops->update(all[i], dt);
}

int main(void) {
    Actor *all[3];
    all[0] = Actor_New(&SOLDIER, "ada", 1, 100);
    all[1] = Actor_New(&TURRET, "gun", 2, 250);
    all[2] = Actor_New(&SOLDIER, "bob", 2, 80);
    all[0]->target = all[1]; all[1]->target = all[0]; all[2]->target = all[0];
    all[1]->x = 40; all[1]->y = 30;
    for (int t = 0; t < 40; t++) World_Step(all, 3, 1);
    for (int i = 0; i < 3; i++) all[i]->ops->draw(all[i]);
    return 0;
}
