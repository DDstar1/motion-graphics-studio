begin;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
do $$
declare p uuid;c uuid;j uuid;u uuid:='341bf0c2-37dc-4899-a40e-7eee6b18105c';
begin
  insert into public."comfyTR_projects"(owner_id,title) values(u,'Natural motion guard test') returning id into p;
  update public."comfyTR_projects" set motion_adapter='natural' where id=p;
  if (select motion_adapter from public."comfyTR_projects" where id=p)<>'natural' then raise exception 'Draft adapter selection failed';end if;
  insert into public."comfyTR_clips"(project_id,owner_id,position,title,duration,render_profile) values(p,u,0,'Guard test',10,'standard') returning id into c;
  insert into public."comfyTR_render_jobs"(project_id,clip_id,owner_id) values(p,c,u) returning id into j;
  begin
    update public."comfyTR_projects" set motion_adapter='none' where id=p;
    raise exception 'Active job allowed adapter change';
  exception when others then if sqlerrm<>'Duplicate this project without videos before changing its motion adapter' then raise;end if;end;
  update public."comfyTR_render_jobs" set status='failed' where id=j;
  update public."comfyTR_clips" set video_url='r2:videos/'||u||'/'||p||'/'||c||'/test.mp4' where id=c;
  begin
    update public."comfyTR_projects" set motion_adapter='none' where id=p;
    raise exception 'Existing video allowed adapter change';
  exception when others then if sqlerrm<>'Duplicate this project without videos before changing its motion adapter' then raise;end if;end;
end $$;
select 'draft selection and active/video locks passed' as result;
rollback;
