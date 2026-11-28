import { GridManager } from './GridManager';
import { move, posKey, rotateDirection } from './DirectionUtils';
import { Direction, GoalConfig, GridPos, PathNode, PlacementCandidate, PreviewResult, RunnerColor, RunnerState } from './GameTypes';
import { resolveTileConfig } from './TileDefinitions';

export class RouteSimulator {
  static simulate(
    grid: GridManager,
    runner: RunnerState,
    goals: GoalConfig[],
    candidate?: PlacementCandidate,
    portals?: Array<{ a: GridPos; b: GridPos }>,
  ): PreviewResult {
    const tempGrid = grid.clone();
    if (candidate) {
      tempGrid.setTile(candidate, candidate.tile);
    }

    const path: PathNode[] = [];
    let secondaryPath: PathNode[] | undefined;
    const visited = new Set<string>();
    let current: GridPos = { row: runner.row, col: runner.col };
    let direction = runner.direction;
    let color = runner.color;
    const requiredGoals = goals.filter((goal) => goal.required);
    const litGoals = new Set<string>(goals.filter((goal) => goal.lit).map((goal) => posKey(goal)));
    const maxSteps = tempGrid.rows * tempGrid.cols * 2;

    for (let step = 0; step < maxSteps; step++) {
      const next = move(current, direction);
      const stateKey = `${posKey(next)}:${direction}:${color}`;

      if (!tempGrid.isValid(next)) {
        path.push({ ...next, result: 'dead', color });
        return { path, secondaryPath, success: false, reason: '前方是虚空' };
      }

      if (tempGrid.isObstacle(next)) {
        path.push({ ...next, result: 'blocked', color });
        return { path, secondaryPath, success: false, reason: '前方被障碍阻挡' };
      }

      const goal = this.findGoal(next, goals);
      if (goal && (!goal.color || goal.color === 'none' || goal.color === color)) {
        const goalKey = posKey(goal);
        if (requiredGoals.length === 0) {
          path.push({ ...next, result: 'goal', color });
          return { path, secondaryPath, success: true };
        }
        litGoals.add(goalKey);
        const complete = requiredGoals.every((requiredGoal) => litGoals.has(posKey(requiredGoal)));
        path.push({ ...next, result: complete ? 'goal' : 'pass', color });
        if (complete) {
          return { path, secondaryPath, success: true };
        }
        current = next;
        continue;
      } else if (goal) {
        path.push({ ...next, result: 'blocked', color });
        return { path, secondaryPath, success: false, reason: '光的颜色不匹配' };
      }

      // Paired spatial portal teleportation (enter portal A -> exit portal B keeping direction)
      if (portals && portals.length > 0) {
        let dest: GridPos | null = null;
        for (const p of portals) {
          if (p.a.row === next.row && p.a.col === next.col) {
            dest = p.b;
            break;
          }
          if (p.b.row === next.row && p.b.col === next.col) {
            dest = p.a;
            break;
          }
        }
        if (dest) {
          if (visited.has(stateKey)) {
            path.push({ ...next, result: 'loop', color });
            return { path, secondaryPath, success: false, reason: '路线形成循环' };
          }
          visited.add(stateKey);
          const exitStateKey = `${posKey(dest)}:${direction}:${color}`;
          if (visited.has(exitStateKey)) {
            path.push({ ...dest, result: 'loop', color, teleported: true });
            return { path, secondaryPath, success: false, reason: '路线形成循环' };
          }
          visited.add(exitStateKey);
          path.push({ ...next, result: 'pass', color });
          path.push({ ...dest, result: 'pass', color, teleported: true });
          current = dest;
          continue;
        }
      }

      const tile = tempGrid.getTile(next);
      if (!tile) {
        path.push({ ...next, result: 'dead', color });
        return { path, secondaryPath, success: false, reason: '前方没有水晶路' };
      }

      if (visited.has(stateKey)) {
        path.push({ ...next, result: 'loop', color });
        return { path, secondaryPath, success: false, reason: '路线形成循环' };
      }
      visited.add(stateKey);

      const config = resolveTileConfig(tile);
      if (config.colorFilter && config.colorFilter !== 'none' && config.colorFilter !== color) {
        path.push({ ...next, result: 'blocked', color });
        return { path, secondaryPath, success: false, reason: '光的颜色不匹配' };
      }

      if (config.colorPaint && config.colorPaint !== 'none') {
        color = config.colorPaint;
      }

      const out = config.routing[direction];
      if (!out || out === 'dead') {
        path.push({ ...next, result: 'dead', color });
        return { path, secondaryPath, success: false, reason: '水晶方向不连通' };
      }

      // 分光水晶：激发金色分支折射光流
      if ((tile.type === 'splitter' || config.skill === 'splitter') && !secondaryPath) {
        const splitDir = rotateDirection(direction, 1);
        secondaryPath = this.traceSecondaryPath(tempGrid, next, splitDir, 'yellow', goals, maxSteps, portals);
      }

      path.push({ ...next, result: 'pass', color });
      current = next;
      direction = out;

      if (config.jumpDistance && config.jumpDistance > 0) {
        for (let i = 0; i < config.jumpDistance; i++) {
          const landing = move(current, direction);
          if (!tempGrid.isValid(landing)) {
            path.push({ ...landing, result: 'dead', color });
            return { path, success: false, reason: '跃迁落入虚空' };
          }
          if (tempGrid.isObstacle(landing)) {
            path.push({ ...landing, result: 'blocked', color });
            return { path, success: false, reason: '跃迁被障碍阻挡' };
          }
          const jumpGoal = this.findGoal(landing, goals);
          if (jumpGoal && (!jumpGoal.color || jumpGoal.color === 'none' || jumpGoal.color === color)) {
            const goalKey = posKey(jumpGoal);
            if (requiredGoals.length === 0) {
              path.push({ ...landing, result: 'goal', color });
              return { path, secondaryPath, success: true };
            }
            litGoals.add(goalKey);
            const complete = requiredGoals.every((requiredGoal) => litGoals.has(posKey(requiredGoal)));
            path.push({ ...landing, result: complete ? 'goal' : 'pass', color });
            if (complete) {
              return { path, secondaryPath, success: true };
            }
          } else {
            path.push({ ...landing, result: 'pass', color });
          }
          current = landing;
        }
      }
    }

    return { path, secondaryPath, success: false, reason: '路线过长或无法抵达终点' };
  }

  private static traceSecondaryPath(
    grid: GridManager,
    start: GridPos,
    initialDir: Direction,
    initialColor: RunnerColor,
    goals: GoalConfig[],
    maxSteps: number,
    portals?: Array<{ a: GridPos; b: GridPos }>,
  ): PathNode[] {
    const secPath: PathNode[] = [];
    let cur = start;
    let dir = initialDir;
    let col = initialColor === 'none' ? 'yellow' : initialColor;
    const visited = new Set<string>();

    for (let s = 0; s < Math.min(maxSteps, 12); s++) {
      const next = move(cur, dir);
      if (!grid.isValid(next)) {
        secPath.push({ ...next, result: 'dead', color: col });
        break;
      }
      if (grid.isObstacle(next)) {
        secPath.push({ ...next, result: 'blocked', color: col });
        break;
      }
      const goal = this.findGoal(next, goals);
      if (goal) {
        secPath.push({ ...next, result: 'goal', color: col });
        break;
      }
      if (portals && portals.length > 0) {
        let dest: GridPos | null = null;
        for (const p of portals) {
          if (p.a.row === next.row && p.a.col === next.col) {
            dest = p.b;
            break;
          }
          if (p.b.row === next.row && p.b.col === next.col) {
            dest = p.a;
            break;
          }
        }
        if (dest) {
          const pKey = `${posKey(next)}:${dir}`;
          const exitKey = `${posKey(dest)}:${dir}`;
          if (visited.has(pKey) || visited.has(exitKey)) {
            secPath.push({ ...next, result: 'loop', color: col });
            break;
          }
          visited.add(pKey);
          visited.add(exitKey);
          secPath.push({ ...next, result: 'pass', color: col });
          secPath.push({ ...dest, result: 'pass', color: col, teleported: true });
          cur = dest;
          continue;
        }
      }
      const tile = grid.getTile(next);
      if (!tile) {
        secPath.push({ ...next, result: 'dead', color: col });
        break;
      }
      const key = `${posKey(next)}:${dir}`;
      if (visited.has(key)) {
        secPath.push({ ...next, result: 'loop', color: col });
        break;
      }
      visited.add(key);

      const cfg = resolveTileConfig(tile);
      const out = cfg.routing[dir];
      if (!out || out === 'dead') {
        secPath.push({ ...next, result: 'dead', color: col });
        break;
      }
      secPath.push({ ...next, result: 'pass', color: col });
      cur = next;
      dir = out;
    }
    return secPath;
  }

  private static findGoal(pos: GridPos, goals: GoalConfig[]): GoalConfig | null {
    return goals.find((goal) => goal.row === pos.row && goal.col === pos.col) ?? null;
  }
}
