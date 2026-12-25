/** The photo viewer of the hub with the photos of the mock-up in it, and a name at every face. */
import type { ComponentProps, ReactNode } from 'react'
import { PhotoStage as Stage } from '../../src/hub/PhotoStage'
import type { Face, Photo } from '../model/family'
import { useFamily } from '../model/store'
import { photoUrl } from './pictures'

export function PhotoStage({ names, renderName, ...rest }: Omit<ComponentProps<typeof Stage<Photo>>, 'src' | 'over'> & {
  /** Whether the names are shown at the faces. */
  names: boolean
  renderName: (face: Face) => ReactNode
}) {
  const index = useFamily()
  return <Stage {...rest} src={photoUrl} over={p => names && (index.facesOn.get(p.id) ?? []).map(f => (
    <div key={f.id} className="photo-face" style={{
      left: `${f.box[0] / p.width * 100}%`, top: `${f.box[1] / p.height * 100}%`,
      width: `${(f.box[2] - f.box[0]) / p.width * 100}%`, height: `${(f.box[3] - f.box[1]) / p.height * 100}%` }}>{renderName(f)}</div>
  ))} />
}
